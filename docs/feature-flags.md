# Feature Flags

**Status:** Active. Application API: OpenFeature. Remote control plane: Datadog
Feature Flags (ETP-5751), with ConfigCat kept as a fallback until the cutover.

Components use `useFeatureFlag(key, fallback)` from `lib/flags` (numeric flags, ETP-5676,
use `useNumberFlag(key, fallback)` with a numeric default in
`flag-keys.js`). Provider SDKs are never imported here: `lib/observability/sdk.js` is the one
file allowed to import them (ETP-4578), and the bootstrap receives the Datadog flags SDK by
injection — `createFlagProvider({ datadogLoader })` defaults to `loadDatadogFlags` from that
module. Flag exposure events are telemetry, so the flags SDK is a provider SDK like the RUM ones
and must share their single egress point. Flag keys and shipped safe boolean defaults are
centralized in `lib/flags/flag-keys.js`. Flags are visual gating only, never an
authorization boundary; backend access checks are independent.

## Provider precedence and configuration

1. A nonempty boolean map in `VITE_FEATURE_FLAGS` selects deterministic
   `TypedInMemoryProvider` values, merged over shipped defaults. It bypasses
   every remote provider while remaining eligible for Datadog RUM exposure
   context when Datadog RUM is enabled, keeping development and E2E independent
   of remote settings.
2. Otherwise a remote provider is chosen by `resolveRemoteFlagProvider`:
   - **Datadog Feature Flags** (`@datadog/openfeature-browser`) when its
     credentials are complete — the RUM `VITE_DATADOG_APPLICATION_ID`,
     `VITE_DATADOG_CLIENT_TOKEN`, `VITE_DATADOG_SITE` and `VITE_APP_ENV`. No new
     secret: the flag SDK uses the RUM application and its public client token.
     `VITE_DATADOG_ENABLED` is not required, so flags and RUM telemetry switch
     independently.
   - **ConfigCat** (`@openfeature/config-cat-web-provider`, auto-polling) when
     `VITE_CONFIGCAT_SDK_KEY` is set.

   `VITE_FLAGS_PROVIDER=datadog|configcat` names the preference; unset, Datadog
   wins. A preferred provider that is not configured falls through to the other
   one (with a warning) rather than to defaults; an unknown value warns and is
   treated as unset.
3. Otherwise the in-memory safe defaults apply.

| Variable | Meaning |
|---|---|
| `VITE_FEATURE_FLAGS` | JSON map of flag key to boolean or finite number, for example `{"public-api-keys":true,"some-numeric-flag":10}` |
| `VITE_FLAGS_PROVIDER` | `datadog` or `configcat`; preference between configured remote providers, default `datadog`. CI sets it from the `VITE_FLAGS_PROVIDER` Actions variable, which is the rollback lever to ConfigCat |
| `VITE_DATADOG_APPLICATION_ID`, `VITE_DATADOG_CLIENT_TOKEN`, `VITE_DATADOG_SITE` | Shared with RUM; enable Datadog Feature Flags |
| `VITE_APP_ENV` | Datadog flag environment (`production`, `experimental`, `staging`, `development`) |
| `VITE_CONFIGCAT_SDK_KEY` | ConfigCat browser SDK key for the selected environment (fallback) |
| `VITE_CONFIGCAT_POLL_SECONDS` | Positive ConfigCat refresh interval, default 60 seconds |

Mixpanel is an optional analytics destination.

### Datadog Feature Flags

The provider posts the OpenFeature evaluation context to Datadog's flag CDN
(`ff-cdn.<site>`) and receives the assignments precomputed for that context. It
refetches when the normalized evaluation context changes (sign-in, account/company switch or logout); identical settled or in-flight context publications are deduplicated and
emits `ConfigurationChanged`, which `useFeatureFlag` already rereads on. **It does
not poll**: a dashboard change reaches an open tab on its next context change or
reload, not within a poll interval as with ConfigCat. The last configuration is
cached in IndexedDB per client token and used as a `STALE` fallback only when the network fails and the cached context matches. Reads are guarded against assignments accepted for a different context: a failed company/account switch or logout cannot expose the previous account's flag values. Same-context cached assignments remain usable.

Datadog flag environments map one to one to `VITE_APP_ENV`. Only **Experimental**
and **Production** are enabled in Datadog today; a build whose environment is
disabled there (staging, development) resolves every flag to its code default.
Targeting rules match the `email` context attribute case-sensitively against
lowercase values, so `buildEvaluationContext` sends it trimmed and lowercased;
they bucket on `targetingKey`, which is sent unchanged; Datadog requires every context attribute to be a flat primitive,
which `buildEvaluationContext` guarantees.

**One RUM exposure source.** The SDK ships three telemetry paths. Two stay on —
exposure logging and aggregated evaluation telemetry — because they feed the
Feature Flags product's own intake, which nothing else reports to. The third,
`enableRumFeatureFlagTracking`, is **off**: the exposure hook in
`flag-exposure.js` already adds every real evaluation to RUM for every provider.
Leaving both on would record each flag twice in RUM, under the raw key
(`public-api-keys`) from the SDK and under the sanitized key
(`public_api_keys`) from the hook, and the SDK would also merge the RUM user
into the evaluation context.

**Data sent to Datadog.** The browser POSTs the whole evaluation context —
`targetingKey` (trimmed original-case email), the opaque `accountId`, the lowercase `email`, ConfigCat-compatible `Email`, and the AD_Client under `clientId` plus its legacy `account_id` alias —
to Datadog's flag CDN (`ff-cdn.datadoghq.eu`) to get its assignments, and the
exposure and evaluation-telemetry events go to Datadog's intake. The backend
(`GoFeatureFlags`, com.etendoerp.go) shares the email targeting key, `email`/`Email` attributes and `clientId`; the browser keeps its additional opaque account and legacy analytics attributes. This is accepted
under the same Datadog data processing as our logs and RUM. Note the difference
from ConfigCat, which downloads the rules and evaluates in the client: with
Datadog the context, account email included, leaves the client.

### Rollout, proof and rollback

Turn Datadog on in Experimental first. Before Production, prove each end reads Datadog and not
ConfigCat: the SPA must `POST` to `ff-cdn.datadoghq.eu/precompute-assignments?dd_env=experimental`
and make no request to `cdn-global.configcat.com`, and a targeting rule on lowercase `email` for one
tester, added only in Datadog's Experimental environment, must change what that tester sees (a flag
that resolves the same on both control planes proves nothing). The step-by-step check, shared with
the backend, is in `etendo-go-infraestructure/COMO-REEMPLAZAR-AL-TUTI.md`, section *Datadog Feature
Flags (ETP-5751)*.

**Rollback:** set the `VITE_FLAGS_PROVIDER` Actions variable to `configcat` and redeploy. The
backend rolls back independently, by removing `DD_FEATURE_FLAGS_ENABLED` from its task definition
(com.etendoerp.go `docs/feature-flags-and-tenant-upgrade.md` §1).

### Flags panel CLI

The rollout panel (`https://flags.jc.proxy.vpn.etendo.cloud`, Google login) manages each
flag's stage (`off`/`alpha`/`beta`/`ga`), its alpha/beta rings (emails and `@groups`) and pushes
them to Datadog. `cli/src/flags-panel.js` calls the same JSON API from the terminal. The bot monitor
CLI (`make bots`) reuses its login. Full guide (login flow, session, every command, environment
variables, exit codes, troubleshooting): [flags-cli.md](flags-cli.md).

```bash
make flags ARGS=login                        # approve in the browser; the session renews itself
make flags ARGS="list --mine"                # flags I own or whose audience includes me
make flags ARGS="stage grid-column-views beta"
make flags ARGS="apply grid-column-views"    # dry run: prints the plan
make flags ARGS="apply grid-column-views --yes"
```

`stage`, `ring` and `env` only change the panel's desired state; nothing reaches Datadog until
`apply --yes`, and `apply` is a dry run by default. `make flags ARGS=help` lists every command.

### ConfigCat (fallback)

The ConfigCat provider fetches assignments at initialization and polls for
changes at `VITE_CONFIGCAT_POLL_SECONDS`. OpenFeature context changes update the
ConfigCat evaluation user through the provider. Closing the provider releases
the ConfigCat client. Its dependencies stay installed until the cutover is
complete; remove them, this section and the CI key together.

### Readiness

Network configuration fetches have an eight-second timeout (Datadog through the
SDK's `withTimeout`, ConfigCat through `maxInitWaitTimeSeconds`). The bootstrap
bounds provider readiness to ten seconds, never rejects to application startup
and never blocks rendering. A provider that fails to load or initialize leaves
the declared defaults in place. A timed-out or aborted request of the flag SDK
(for example in a context change) is logged as a warning through the OpenFeature
logger installed by `initFeatureFlags` and reported as a `feature_flags_diagnostic`
event (`reason: timeout`), not as a `console.error`; other SDK errors still reach
the error log. Synchronous hook reads use shipped defaults
before readiness and when evaluation fails. Provider/context/configuration
events cause subscribers to reread; the readiness notification also rereads on
the next microtask to account for OpenFeature provider installation ordering.

## Identity and privacy

`buildEvaluationContext` uses the trimmed original-case account email as
`targetingKey`, matching backend `FeatureFlagContext.forAccount`. Lowercase `email`
and original-case `Email` support targeting rules on Datadog and ConfigCat.
`accountId` remains the opaque platform account ID. `clientId` and the compatibility
alias `account_id` both identify the AD_Client company, a different identity.
An ERP username is a temporary fallback until the account email is known.

`useAccountIdentity` consumes the authenticated `account` from `useAuth()` instead
of looking it up again. Changing company retains the same account and publishes
one updated context. A real account switch clears the prior account first, even
when the ERP username and company are unchanged. Token rotation does not resolve
an already resolved identity again. An unresolved legacy lookup can retry when its
credential changes. Unresolved cookie and legacy contexts also receive at most two
automatic retries (after 500 ms and 1500 ms), cancelled on identity change or unmount;
successful contexts never poll. A legacy session without a complete account uses
`refreshAccountIdentity` and `/sws/neo/session`; incomplete authoritative accounts
cannot inherit another account's cached email.

Stored account fields are not proof of which account owns a cookie session.
Bootstrap and session telemetry do not restore unverified account cache data.
An authoritative account or validated session lookup owns cache replacement;
a different cached owner triggers cleanup first. Cookie sessions without a bearer
token remain valid. Only a normalized empty session clears the account on logout.
Generation, identity snapshot and AbortSignal guards discard stale lookups,
including an A-to-B-to-A company change. Provider `Error` and `Stale` events also
refresh mounted flag hooks; a same-context stale configuration is retained.

Do not target rules on secrets or rely on browser flags for entitlement. The
browser client token and evaluated assignments are visible to the browser.
Account and tenant attributes must match backend targeting conventions.

## Telemetry kill switches

`telemetry-kill-all` and `telemetry-kill-<datadog|aws-rum|mixpanel>` are operational
switches read by the observability layer, not feature flags: `true` STOPS telemetry, the
default is `false`, they are never exposed as flag exposures and they are not tracked in
`flags-registry.json`. See [Kill Switch](ops/app-shell-observability.md#kill-switch).

## Exposure events and rollout

The existing OpenFeature exposure hook emits the catalog-backed
`feature_flag_evaluated` event through the common analytics fan-out. Provider
name is a stable label pinned in `createFlagProvider` (`datadog` or
`ConfigCatWebProvider`), so minification cannot fragment it. There is
one provider registration and one common hook per startup.

Whichever remote provider is active, Datadog RUM receives the evaluated flag
context through this hook alone (see *One RUM exposure source* above). Evaluated flag values
enrich RUM view and error events automatically, and the RUM adapter also
attaches them to vital, action, long-task and resource events.
The RUM SDK adds view and error contexts implicitly; the adapter passes the four
supported additional event types explicitly. This native RUM enrichment remains
separate from the catalog-backed `feature_flag_evaluated` business event, so it
does not create duplicate manual exposure events. The OpenFeature hook sends
only real provider evaluations to `datadogRum.addFeatureFlagEvaluation`; the
startup no-op provider is excluded from RUM context while remaining visible in
the business exposure audit.

Define flags in Datadog Feature Flags with the exact kebab-case code key
(boolean or numeric) and enable them per environment.
While ConfigCat remains the fallback, keep the same keys there with a separate
SDK key per deployment target.
See [observability operations](ops/app-shell-observability.md#datadog-migration-etp-5605)
for CI credentials, releases, source maps and optional Mixpanel.

Validation covers deterministic local precedence, remote provider selection,
missing configuration, readiness failure, context changes, polling, logout and
stale identity responses. Live dashboard toggling and assignment intake require
real Datadog (or ConfigCat) credentials and are separate from mocked/unit
verification.

Official provider references: [Datadog Feature Flags — JavaScript](https://docs.datadoghq.com/feature_flags/client/javascript/),
[ConfigCat OpenFeature Web Provider](https://github.com/open-feature/js-sdk-contrib/tree/main/libs/providers/config-cat-web-provider).

On a direct authenticated username/tenant switch, `useAccountIdentity` clears the
old account cache, OpenFeature context and observability SDK profiles first,
without logging out or changing the live cookie/bearer session. New identity
resolution starts after reset completes; a failed resolution stays anonymous
instead of retaining the previous account. Ordinary rerenders for the same
username/client do not reset identity. Business events wait for the provider
identity reset barrier before dispatching.

## Architecture: flag code layout

Each flag owns its implementation files. Shared files contain greppable toggle
points only, never flag-specific business logic. Framework files (`lib/flags/`
and backend `featureflags/`) belong to no individual flag. Keep safe defaults
centralized and visual gates independent of authorization. Register owned paths
and debt at the start of a flag's life, following [flag debt](flag-debt.md) and
[the technical debt playbook](technical-debt-playbook.md).

The former `tenant-upgrade` flag is retired; permanent payment/entitlement rules
are documented in [paid tenant infrastructure](paid-tenant-infrastructure.md).

The former `demo-data-transfer` flag is retired too (ETP-5480): the demo-to-productive transfer is
permanent; see "`demo-data-transfer` — retired" in `com.etendoerp.go`
`docs/feature-flags-and-tenant-upgrade.md`.

## Backend-only flags

A flag evaluated only in `com.etendoerp.go` (backend framework `featureflags/`, see
*Architecture: flag code layout* above) has **no key in `flag-keys.js`, and none must be added**:
the SPA reacts to what the backend answers, never to the flag itself — a browser key would be a
second evaluator on a different control plane. Its header (description, TTL, `defaultValue`) is registered in
[`flags-registry.json`](../flags-registry.json) with `"scope": "backend"`. Its owned paths and specs are a
contribution in `com.etendoerp.go`'s own `flags-registry.json`.
Its behaviour is documented in its topic doc and in `com.etendoerp.go`
`docs/feature-flags-and-tenant-upgrade.md`. This page keeps only the list:

| Key | Registry entry | Topic doc |
|---|---|---|
| `bank-bounce-suggestions` | `bank-bounce-suggestions` | ETP-5581 (TTL placeholder 2026-12-31). Backend-only, per account: gates the automatic bounce-pair suggestions of the bank reconciliation for PSD2-synced accounts (the "Rechazos bancarios" section of the auto-match modal, the pair review in the reconciliation panel, accepting a pair). ETP-6359 adds an AI second layer under this same flag plus a configured Decisions API key — no flag of its own, by product decision (the ticket asked for a separate `bank-bounce-ai` flag; it was deliberately not created): the auto-match answer may carry `bounceAiAssessments`, rendered as percentages, an ordered and, when clear, preselected list of outflows in the panel, the outflow an ambiguous pair shows and excludes in the modal, and discards (panel and modal) that send `choiceSource`; absent, an ambiguous pair is resolved in the panel as in ETP-5581. The SPA only renders what the auto-match answer carries. Honouring already-discarded lines is gated too: with the flag off they are plain pending lines, as before ETP-5581; only the stored account counter *Por conciliar* keeps leaving them out (known limitation in the registry entry). Registered on day one, before any code; backend: `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md` |
| `billing-reconciliation-schedule` | `billing-reconciliation-schedule` | Go-live (flag plus production Process Request): "2.10 Billing reconciliation go-live" in `com.etendoerp.go` `docs/open-and-notable-topics.md`; behaviour: "`billing-reconciliation-schedule` (ETP-5048)" in `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md` |
| `bp-portal-link` | `bp-self-service-portal` | [BP self-service portal](plans/2026-09-10-bp-self-service-portal.md), extended to every sales document email with 48 h links and renewal by [ETP-6209](plans/2026-11-11-customer-portal-sales-documents.md) — with the flag on, the portal link replaces the email's download button; backend: `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md` |
| `company-actions` | `company-actions` | ETP-6733 (TTL placeholder 2027-03-31). Web and backend, per account (lowercase `email` rules): on, "Mis empresas" answers a pending invitation in place (Accept / Decline), renames an owned company and leaves an invited one, and the Users window revokes an unanswered invitation and resends a revoked one; off, the invitation points at its email link and none of those actions is shown. `CompanyActionsFlag` (`com.etendoerp.go`) refuses the endpoints with 403 `feature_disabled` while off. Not gated (fixes): an unaccepted invitee is not a member, and the user count follows the seat rule; flows: [`app-shell-functional-flows.md`](generated-custom-windows/app-shell-functional-flows.md) §3.2a-quinquies-bis/ter; backend: `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md` |
| `currency-conversion-v2` | `currency-conversion-v2` | ETP-6365 (TTL placeholder 2027-03-31). Backend-only, per account (lowercase `email` rules): `CurrencyConversionV2Flag` gates the manual conversion rate writes of `conversion-rates` (`createManualCurrency`, `createManualRate`, `updateManualRate`, `previewManualRate`, DELETE: `403 feature_disabled` when off, every channel; the MCP only sees the read actions). The browser reads `capabilities.currencyConversionV2` off `SFWindowAccessMap` (`CURRENCY_CONVERSION_V2_CAPABILITY`, `CurrencyConversionRoute`): on, the redesigned Currency Conversion page; off, the generated window read-only under its old name. No web key. The menu has two alternate entries on the `conversion-rates` route: on, *Currency Conversion* in System › Settings (`capability: "currencyConversionV2"`); off or capabilities not loaded yet, the pre-ETP-6365 *Conversion Rates* / *Rangos de conversión* in Finance (`conversion-rates-legacy`, `hideWhenCapability: "currencyConversionV2"`, see *Menu entries gated by a capability* below); window guide: [`conversion-rates.md`](generated-custom-windows/conversion-rates.md); backend: `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md` |
| `environment-access-enforcement-off` | `environment-access-enforcement-kill-switch` | [Paid tenant infrastructure](paid-tenant-infrastructure.md) §3.7; local testing: [`stripe-local-testing.md`](stripe-local-testing.md) "The 402 body and the kill switch"; operating it: "Operating environment-access enforcement" in `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md` |
| `fiscal-model-390` | `fiscal-model-390` | ETP-5716 (TTL 2027-01-01): hides the whole Modelo 390 — the catalog answer drops it and marks it `_unavailable`, and every surface (catalog drawer, declarations list, Organization's Modelo 390 section) reacts to that answer; [fiscal models guide](generated-custom-windows/fiscal-models.md) "Modelo 390 behind the backend-only flag `fiscal-model-390`"; backend: `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md` |
| `dynamic-tax-report` | `dynamic-tax-report` | ETP-6618 (TTL placeholder 2027-03-31). Backend-only, per account (lowercase `email` rules): `TaxReportFlag` makes `TaxReportHandler` answer the interactive view (`response.data.view`: grouping, filters, search, sort, KPIs) and `generate_tax_report` advertise its parameters; off, the handler and the MCP schema are byte for byte as before. The browser reads `capabilities.dynamicTaxReport` off `SFWindowAccessMap` (`DYNAMIC_TAX_REPORT_CAPABILITY`, `useDynamicReportFlags`) to open `DynamicTaxView`; independent of `dynamic-reports`. No web key. Exports print `meta.taxes` (core `buildRenderTaxes`) only for the dynamic view. Not gated: the `@NeoExtension` migration of `TaxReportHandler` changes the MCP resource attribute `reportHandler` from `taxReportHandler` to `TaxReportHandler` whatever the flag says (as ETP-5581), so "byte for byte when off" covers the report answer and the tool schema, not that attribute; window guide: [`tax-report.md`](generated-custom-windows/tax-report.md); backend: `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md` |
| `invoice-inbox` | `invoice-inbox` | ETP-6047 (TTL 2027-01-31, provisional). Backend-only, per account (lowercase `email` rules): gates the Invoice Inbox upload endpoint (evaluated at request entry, never in the OCR worker) and, through `capabilities.invoiceInbox` off `SFWindowAccessMap` (ETP-6049), the inbox menu entry and page. No web key: the browser only reads the capability. The page's Discard (batch bar and row trash, ETP-6049) calls the NEO action `POST /sws/neo/invoice-inbox/header/{id}/action/discard`, behind the same backend gate; with the flag off it answers `403 feature_disabled` and the SPA stops the batch. The table, window and read-only NEO spec ship unconditionally; backend: `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md` |
| `purchase-invoice-auto-matching` | `purchase-invoice-auto-matching` | ETP-6520 (TTL placeholder 2027-04-30). Backend-only, per account (lowercase `email` rules): `PurchaseInvoiceAutoMatchingFlag` gates the automatic linking of a purchase invoice's stocked-item lines to completed goods receipts and then purchase orders on completion (every channel), and the per-line `matching` result of the Invoice Inbox confirm answer (off answers `matching: []`). No web key: the SPA only reads `matching` defensively. NOT behind the flag: the rollback of any non-200 invoice completion (declared in the registry as `ungated-completion-rollback`). Plan: [plans/2026-12-14-purchase-invoice-auto-matching-plan.md](plans/2026-12-14-purchase-invoice-auto-matching-plan.md); behaviour: `generated-custom-windows/invoice-inbox.md` "Matching result per line" and `com.etendoerp.go` `docs/neo-headless.md` (Invoice Inbox, *Purchase invoice auto-matching*) and `docs/feature-flags-and-tenant-upgrade.md` |
| `stripe-tax-checkout` | `stripe-tax-checkout` | ETP-6322 (TTL placeholder 2027-03-31). Backend-only, per account (lowercase `email` rules): `StripeTaxCheckoutFlag` makes a new Stripe Checkout Session charge the VAT with Stripe Tax and ask for a billing address and a tax id; off, no VAT is charged. Turn it on only where Stripe Tax is configured. No web key; backend: `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md` and `docs/payments-api.md` |
| `psd2-sync-refresh` | `psd2-sync-refresh` | ETP-6500 (TTL placeholder 2027-03-31). Backend-only, per account (lowercase `email` rules): `Psd2SyncRefreshFlag` makes the manual bank sync (`financial-account-bank-connection` `sync`, REST and MCP `syncBank`) ask Salt Edge to refresh the connection first (waiting at most 20 s), then import; the answer adds `importedCount`, `refreshOutcome`, `nextRefreshInMinutes` and a coded, translated message. Off: the sync only reads what Salt Edge holds, as before. No web key; the SPA shows the backend message. Not gated: the `ClassicMessageRemap` (group D) translations of five PSD2 module messages (stale or inactive connection, fetch-interval warning, per-connection fetch error, no active connection) apply on every NEO and MCP exit, flag on or off. The scheduled process and Classic's Get Bank Statement never refresh; backend: `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md` |
| `custom-fields` | `custom-fields` | ETP-6587 (TTL 2027-03-31, placeholder until the alpha rollout, ETP-6592). Backend-only, per tenant on every channel (lowercase `email` rules): evaluated for the tenant owner's account email, never the request user or the key's user (ETP-6831, ETP-6882, [`public-api.md`](public-api.md) §4.14), so the ring must hold the owner's email and turns it on for the whole tenant: gates the custom fields feature (etendo-ai/etendo-ai#12): `CustomFieldsFlag` makes the `attribute-definition` NEO spec, and any list request carrying `attrGrid`/`attrFilters`/`attrSortDef`/`attrSortDir`, answer `403 feature_disabled` when off, and `capabilities.customFields` off `SFWindowAccessMap` gates the Settings entry (ETP-6589), the tab (ETP-6590) and the grid columns (ETP-6591). No web key: the browser only reads the capability. The Settings › *Custom fields* entry (`custom-fields` route, `CustomFieldsSettingsPage`) declares `"capability": ["customFields", "isAdminOrClientAdmin"]` (both required, see *Menu entries gated by a capability*) and the page gates itself on the same two keys (`CUSTOM_FIELDS_CAPABILITY`); page guide: [`custom-fields.md`](generated-custom-windows/custom-fields.md). The `ETGO_ATTR_*` tables ship unconditionally; backend: `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md` |
| `sepa-remittances` | `sepa-remittances` | ETP-6148 (TTL 2027-03-31, provisional). Backend-only, per account (lowercase `email` rules): gates the automatic linking of the two SEPA remittance payment methods when a **Bank** financial account is created (manual create and bank-connection `createAndLink`, with lazy per-client provisioning; 409 `ETGO_RemittanceProvisioningConflict` on a race), the default SEPA mandate of a customer and the `remittance` spec (`403 feature_disabled` when off). There is no per-account «Admite remesas» switch and no `EM_ETGO_Allow_Remittance` column (removed in ETP-6148). The browser reads `capabilities.sepaRemittances` off `SFWindowAccessMap` (`SEPA_REMITTANCES_CAPABILITY`) for the menu entry, the page guard and the contact mandate section. The SPA shows no creditor identifier and no schemes. No web key. The remittance status is REM's own `REM_REMITTANCE.REMITTANCE_STATUS`, added in ETP-6148 on `feature/ETP-6148` and set by REM's processes; the remittance PR must be merged and its module built before this `com.etendoerp.go` change is deployed; backend: `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md` |
| `sii-import-dua` | `sii-import-dua` | ETP-6284 (TTL placeholder 2027-03-31). Backend-only, per account (lowercase `email` rules): `SiiImportDuaFlag` gates turning the purchase-invoice "Importación con DUA" check (`etgoImportDua`) on, the tax-line writes and the `siiDeferredVat` action (`403 feature_disabled` when off, every channel); the browser reads `capabilities.siiImportDua` off `SFWindowAccessMap` (`SII_IMPORT_DUA_CAPABILITY`, `useSiiImportDuaEnabled`) for the Lines-tab check with its DUA and import-taxes cards, the SIF tab's F5 auto-switch and the Confirm of an import invoice without lines. The backend rule that completing an import needs an import tax line (422 `purchaseInvoiceImportWithoutTaxes`) applies only with the flag on. No web key. Reads, the header DUA fields, `hasManualTaxLines`, `aeatsiiFacturaIds` and the refusal of F5 / LC in the one-step invoice creation (422 `purchaseInvoiceImportNotInOneStep`) are not gated; window guide: [`purchase-invoice.md`](generated-custom-windows/purchase-invoice.md); backend: `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md` |
| `structured-address-for-sepa` | `structured-address-for-sepa` | ETP-5806 relaunch (TTL 2026-11-15, driven by [etendosoftware/etendo-ai#24](https://github.com/etendosoftware/etendo-ai/issues/24) — SEPA 2025 rulebooks ban unstructured addresses in remittance files from that date); backend: `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md` |
| `product-movements-tab` | `product-movements-tab` | ETP-5889 (TTL placeholder 2027-01-31). Backend-only, per account: the browser reads `capabilities.productMovements` off `SFWindowAccessMap`; backend: `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md` |
| `unified-support-copilot` | `unified-support-copilot` | Epic ETP-3504, ETP-6521 (TTL placeholder 2027-03-31). Backend-only, per account (lowercase `email` rules): the Copilot (AI agent chat) becomes the one help & support window (support answered by ValerIA through the BFF's `consult_support`, one case per chat, survey in the chat, "Ayuda y soporte" opens it, no floating bubbles), plus the app context of support messages and ValerIA's diagnostics (server log, GitHub, known errors). The browser reads `capabilities.unifiedSupportCopilot` off `SFWindowAccessMap` (`UNIFIED_SUPPORT_CAPABILITY`, `isUnifiedSupportEnabled`; the agent chat itself is GA, no other gate); the AI BFF reads `GET /sws/support/capabilities` with the user's credential and never trusts the browser. No web key. Off: everything as before; backend: `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md` |
| `copilot-native-support` | `copilot-native-support` | Epic ETP-3504, ETP-6521 (TTL placeholder 2027-03-31). Backend-only, per account (lowercase `email` rules), only meaningful with `unified-support-copilot` on (the core publishes unified AND native): the Copilot answers support itself (manual, escalation to a person through the core, diagnostics, files for the support person, product suggestions sent to the team with `etendo_feedback`) without ValerIA. The AI BFF reads `copilotNativeSupport` from `GET /sws/support/capabilities` with the user's credential; the browser reads `capabilities.copilotNativeSupport` off `SFWindowAccessMap` (`COPILOT_NATIVE_SUPPORT_CAPABILITY`) only to offer attaching support files to the agent chat. No web key. Off: the Copilot keeps consulting ValerIA; backend: `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md` |
| `support-human-turns` | `support-human-turns` | Epic ETP-3504 (TTL placeholder 2027-03-31). Backend-only, per account, off by default; needs `copilot-native-support`. While a person from support holds a chat's case (`assigneeKind` `human`, case open), the AI BFF decides per user message whether it is for that person (sent to the case, the AI silent: the answer to any failure or real doubt about the topic) or for the assistant, i.e. another topic, even vaguely put, a follow-up of what it just answered or the reply to a question it asked last (answered, nothing sent); the chat shows "Sent to the team" under the former. On the turns the AI answers, the delivered messages are left out of what it reads and it writes to the case only when that message asks for it. The AI BFF and the browser both read `supportHumanTurns` from `GET /sws/support/capabilities`. No web key. Off: with a person on the case every message goes to them; details: `tools/ai-bff/README.md`, backend: `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md` |
| `support-ticket-on-escalation-only` | `support-ticket-on-escalation-only` | Epic ETP-3504, ETP-6521 (TTL placeholder 2027-03-31). Backend-only, per account (lowercase `email` rules): ValerIA opens the EGS ticket only when a person is needed. No capability and no browser end; ValerIA receives the core's verdict in the ADK session state (`flags`). No web key; backend: `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md` |
| `support-direct-escalation` | `support-direct-escalation` | Epic ETP-3504, ETP-6521 (TTL placeholder 2027-03-31). Backend-only, per account (lowercase `email` rules): on a system failure ValerIA escalates directly and answers discreetly. Same channel as `support-ticket-on-escalation-only` (no capability, no browser end, no web key); backend: `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md` |
| `usage-aggregation-schedule` | `usage-aggregation-schedule` | [Usage measurement](usage-measurement.md) §7.1; go-live (flag plus production Process Request): "5.1 Turning the usage schedule on" in `com.etendoerp.go` `docs/plan-quotas.md`; behaviour: "`usage-aggregation-schedule` (ETP-5051)" in `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md` |

### Backend flags that also have a web key

One flag is evaluated on **both** ends with the same key and the same identity, so it is the exception
to the rule above: `psd2-statement-import-settings` (ETP-6151, TTL placeholder 2026-12-31).

| Key | Web key | Registry entry | What it gates |
|---|---|---|---|
| `psd2-statement-import-settings` | `PSD2_STATEMENT_IMPORT_SETTINGS` in `tools/app-shell/src/lib/flags/flag-keys.js` (default `false`), read only through `hooks/usePsd2ImportSettingsFlag.js` | `psd2-statement-import-settings` (header here, contribution in `com.etendoerp.go`'s `flags-registry.json`) | Required "Importar desde" and statement grouping when linking a PSD2 bank account (connect modal and Edit-account panel), the `import-settings` / financial-account update validation, `maxFetchInterval` on `accounts`, and deleting statements of bank-connected accounts. Off (the default, and what an absent key means) reproduces the behaviour before ETP-6151 |

The browser key is **visual gating only**: the backend (`Psd2ImportSettingsFlag`) evaluates the same
key per account (targeting key = the account email, lowercase `email` attribute) and enforces the
rules on its own, so both ends must be targeted with the same rules or the SPA shows fields the
backend ignores, or the reverse. Backend: `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md`
section "`psd2-statement-import-settings` (ETP-6151)". Feature behaviour:
[financial-account](generated-custom-windows/financial-account.md) and
[financial-account-management](generated-custom-windows/financial-account-management.md).

### Frontend-only flags

`treasury-aging-reports` (ETP-6631, TTL placeholder 2027-03-31): web key `TREASURY_AGING_REPORTS` in `flag-keys.js`, **no backend evaluation** (`AgingReportHandler` answers the same either way). It opens `DynamicAgingView` for `aging-receivable` and `aging-payable` (ETP-6632) and nothing else: it no longer moves the menu (the Tesorería order is fixed, "Informes" right after "Condiciones de pago"). Visual gating only: access is enforced by the handler. Behaviour: [dynamic-reports](dynamic-reports.md) § "Aging reports" and [aging-receivable](generated-custom-windows/aging-receivable.md); retirement steps are in its `flags-registry.json` entry.

`dynamic-stock-report` (ETP-6417, Warehouse cell, TTL placeholder 2027-03-31): web key `DYNAMIC_STOCK_REPORT` in `flag-keys.js`, **no backend evaluation** (`InventoryStockReportHandler` and the `/query` route answer the same either way). It opens `DynamicStockView` for `inventory-stock-report` and nothing else, and is independent of `dynamic-reports`: switching either off does not change the other's reports. Visual gating only; off = the old viewer, byte for byte. Behaviour: [dynamic-reports](dynamic-reports.md) and [report-inventory-stock](generated-custom-windows/report-inventory-stock.md); retirement steps are in its `flags-registry.json` entry.

**Before this ships:** the hosted flag setting `dynamic-stock-report` must be created and turned on for the users who today see the dynamic Stock under `dynamic-reports`, otherwise they fall back to the classic viewer.

**Ends can disagree.** SPA ON + backend OFF: link / createAndLink report success but the import-from date and
grouping are not stored (the first sync imports everything), and delete shows the trash and notice but the
backend answers the old 409. SPA OFF + backend ON: link / createAndLink with empty fields get a 400 whose
English text shows raw in the toast (the SPA translates it only with its flag ON), and the trash for
processed statements is hidden. ON to OFF for an account: the stored date and grouping stay and the PSD2
sync keeps using them, while any grouping can be saved again. Hence: create the flag and its per-email rules
(lowercase `email`) for **both ends at the same time**, enable a test email first, verify on SPA and backend,
then widen. Details: `com.etendoerp.go` `docs/feature-flags-and-tenant-upgrade.md`.

**Control-plane setup (not yet done in any environment):** create a **boolean** flag named exactly
`psd2-statement-import-settings` in Datadog Feature Flags (and the same setting in ConfigCat as the
fallback), **default `false`**, in each environment (production, experimental, staging, development),
then add per-account targeting rules on the lowercase `email` attribute for the accounts to enable. Until
the key exists it resolves to `false` and nobody is targeted.

### Menu entries gated by a capability

A backend-only flag reaches the sidebar through `SFWindowAccessMap`'s `capabilities`, read by two
`menu.json` item keys. Both go through one function, `isHiddenByCapability`
(`tools/app-shell/src/lib/capabilityVisibility.js`), used by `filterMenuGroupsByAccess`
(`windows/registry.js`), the command palette and SideMenu's favorite labels:

| Key | Item shown when | While the map is null / loading |
|---|---|---|
| `"capability": "<key>"` | `capabilities[key] === true` | hidden (fails closed) |
| `"capability": ["<key>", "<key>"]` (ETP-6589) | every listed key `=== true` | hidden (fails closed) |
| `"hideWhenCapability": "<key>"` (ETP-6365) | `capabilities[key] !== true` | shown (the default) |

The list form gates an entry on a flag capability AND a role capability at once, for a backend-only
flag (no web key, so the `featureFlag` + `capability` pair of `api-keys` is not available): the only one
today is Settings › *Custom fields*, `["customFields", "isAdminOrClientAdmin"]`. Code that compares
`item.capability` to one key (the alternates set of SideMenu and the roles matrix, the support-session
owner check) never matches a list, so a list-gated entry is never an alternate nor the owner entry.

A pair — one entry with `capability: K`, its alternate with `hideWhenCapability: K` — is exactly one
visible at a time, the alternate by default, so nobody sees both. When both open the same route,
the alternate gets its own `name` and declares the shared route as a plain `path` (no query
string): name-keyed lookups (React keys, test ids, `windowMap`, the command palette) never collide,
links and the Copilot's window index (`windowRoutes.js`) go to `path`, the favorite label of the
route follows the member visible now, and the roles matrix (`useMenuWindowIndex` →
`buildMenuWindowIndex(capabilities)`, ETP-6388) places the shared window id under the member visible
now; before the capabilities load it falls back to the non-alternate entry. The only pair today is `conversion-rates` /
`conversion-rates-legacy` (`currency-conversion-v2`). Like every flag gate it hides an entry point,
it is not an access boundary: the route and the backend decide on their own.

## Personal business-grid views

`GRID_COLUMN_VIEWS` (`grid-column-views`) is the single switch for personal column
visibility, order and widths. Its shipped default is **false** (the feature ships
dark), including when no provider answers; it is turned on by an explicit remote
provider value of true or a deterministic local override
(`VITE_FEATURE_FLAGS='{"grid-column-views":true}'`, fixed at server start). No per-window
flags are introduced. Saving is explicit and scoped by authenticated user, spec and entity;
filters, sorting, selected rows and business actions are not saved. An entity scope must match
an entity registered in that spec; Unicode letters, digits, `.`, `_`, `-` and parentheses are
supported in entity names. The preference key hashes the spec/entity pair.

**Rollout and rollback.** The flag ships off, so the default build, the push gate and the
default Playwright run exercise the original grids; only the specs specific to this feature
run with it on (they skip themselves unless the server was started with the flag on). To
roll out, turn it on for a chosen environment through the remote provider or
`VITE_FEATURE_FLAGS`, and check the surfaces listed in
[bespoke grid views](bespoke-grid-views.md) there before widening it. To roll back, set it
back to false: every surface returns to its original column layout and no personal-view
request is made. Saved views are not deleted by turning the flag off; they live in the
user's preferences and apply again when it is turned on. A stored view whose schema does not
match the current columns is normalized or ignored, never shown as saved.

**Column width bounds.** A personal width is clamped to 48-1200 px, both when the user
resizes and when a stored view is read back: the 24 px of header padding means a narrower
column would show nothing and would disagree with its body cells. A stored width below 48
is raised to 48; a negative or non-numeric one is ignored and the default width applies.
A narrow window keeps horizontal scroll instead of squeezing columns below that floor.

**Fit a column to its content (ETP-6796).** Double-clicking a column's resize separator, or
pressing Enter on it, sets that column to the width of its widest visible value, header
included, clamped to 48-1200 px. It is measured from the cells as rendered (formatted amounts and
dates, pills, links) and covers the loaded page and the totals row only, so a longer value on
another page can still be truncated. The change marks the view unsaved and persists only on
Save view; the saved format is unchanged. Default widths are still never measured from content.
It is available on the standard ListView list and on the grids built with
`renderGridViewCells`; the lines grid and the other surfaces do not have it yet.

ListView entry points qualify only when the registry identifies a generated page
or an audited forwarding wrapper, and the loaded contract declares the standard
(default or absent) layout (or the explicitly audited product gallery/list layout) with either no custom
header table or the exact audited header-table slot. Missing/malformed
contracts and placeholder/custom layouts fail closed. The audited custom entry
points are amortization, assets, goods-movements, goods-receipt,
internal-consumption, physical-inventory, price-list, purchase-order,
return-to-vendor-shipment, sales-order, sales-quotation, sales-invoice, purchase-invoice,
payment-in, payment-out, user, warehouse, contacts, product, product-category,
goods-shipment, return-material-receipt and financial-account. Their table wrappers
forward props through the generated table to DataTable. InvoiceHeaderTable (invoice specs), PaymentHeaderTable (payment specs) and
UserHeaderTable (user) and ContactsTable (contacts) are admitted only on their matching audited entry point; a
changed header name fails closed. Financial accounts admit only AccountsHeaderTable.
Toolbar visibility and scroll ownership do not affect eligibility. When the resolved
`hideListBar` option hides the normal toolbar, personal-view controls appear once
above the table region; this works with either ListView or table-owned scrolling.
Existing headClass/cellClass column protections remain in force, including the
financial-account column chrome that locks customization under useGridView. Product personal
views apply to its standard list table; switching to gallery hides the personal-view
controls and keeps the cards in their existing layout.

ListModalWindow shares the existing useGridView/GridViewControls persistence and
column-header controls. It requires a kebab-case `api.specName` or `windowName`, a
nonempty entity, matching spec names when both are supplied, and an API contract
base URL equal to `/sws/neo/<spec>` when present. It never derives identity from a
display name or guesses a spec from a URL. Without that stable identity, the modal
retains its original grid without personal-view requests or controls. Selection,
row actions, inline toggles, sorting, filtering and create/edit dialogs retain
their existing semantics. Loading or failed saved views retain the default grid;
controls expose loading, retry and save failure through the shared component.

Effective coverage also includes `InlineLinesPanel` with the stable spec/entity
passed by `DetailView`, the eight financial-account custom grids and both
`ReconciliationSplitPanel` tables for verified scopes, the migrated bespoke
business grids, and the independent Calendar and Not Posted Documents DataTable
surfaces. Existing audited DataTable adapters retain their parent's controller;
rendering DataTable alone does not establish a personal-view scope. The active
inline add-row form temporarily uses the default layout and disables personal-view
controls to preserve alignment; its saved/unsaved personal layout resumes afterward.

Actual limits remain: unaudited/custom list layouts fail closed; mixed or
unverifiable reconciliation candidates have no personal-view request; projections
without a configured entity, permission/assignment matrices, demonstrations and
output/form surfaces are not automatically admitted. `AttachmentsTable` is still
blocked: `/attachments/{tableName}/{recordId}` is a cross-cutting resource without
a configured attachment entity or a collision-free attachment-surface persistence
contract. The owning document's header scope would collide with its list view.
See [bespoke grid inventory](bespoke-grid-views.md),
[standalone DataTable inventory](standalone-datatable-grid-views.md), and
[financial-account inventory](../tools/app-shell/src/windows/custom/financial-account/README.md)
for effective coverage and exact prerequisites. Full verification: `npm run test:all` passed
(1,175 Vitest files; 24,617 tests passed, 2 skipped), and `npm run build` passed. A mock-browser
smoke on `/sales-order` confirmed the default-on column controls and hiding a column. The smoke
stubbed session/access and returned 204 for grid-view requests; authenticated persistence was
not verified. Lint/formatters and human QA remain pending.
