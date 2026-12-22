# E2E Testing Guide

This guide explains how to write automated end-to-end tests for Schema Forge UI windows. There are three ways to create tests, from easiest to most hands-on:

1. **Record** — You record the flow in a browser, Claude turns it into a proper test
2. **Discover + Automate** — Explore with agent-browser, then write Playwright tests
3. **Manual** — Write tests from scratch using known selectors

**Before writing a spec**, follow the reuse-first protocol in
[`testing/test-reuse-policy.md`](testing/test-reuse-policy.md): run
`make find-tests FILE=<path>` and extend an existing spec when one covers the flow, add
`// @covers <path>` for the component(s) the spec drives, and never name a spec after a ticket.
Playwright specs are written by the `tester-functional` agent.

## Prerequisites

```bash
make install-e2e    # Install Playwright + Chromium (one-time)
npm install -g agent-browser && agent-browser install   # Optional: install agent-browser
```

## Quick Reference

| Command | Purpose |
|---------|---------|
| `make dev` | Start dev server (http://localhost:3100) |
| `make test-e2e` | Run all E2E tests with visible browser |
| `make test-e2e-headless` | Run headless (CI mode) |
| `make test-e2e-debug` | Step-by-step debug mode |
| `make test-e2e-ui` | Interactive Playwright UI |
| `make test-e2e-report` | View last HTML test report |
| `make test-e2e-record` | Open recorder — you click, it generates code |
| `make test-e2e-onboarding-integration` | Run the live onboarding integration spec only (requires a live backend, see below) |

### Screenshot capture

Playwright runs do not write functional screenshots by default. This keeps normal
test runs from modifying delivery evidence or producing PNG artifacts. To capture
screenshots explicitly, opt in for that invocation:

```bash
E2E_CAPTURE_SCREENSHOTS=1 npx playwright test --project=mocked
```

`E2E_CAPTURE_SCREENSHOTS` accepts `1`, `true`, or `yes`. When enabled, both the
explicit evidence screenshots and Playwright's automatic failure screenshots are
available. The default is disabled; `0` and any other value also leave capture off.

### Running the specs of one cell

Every spec lives in a folder under `e2e/tests/flows/`, and every folder belongs to a
product cell. The cell names match the `com.etendoerp.go` Java cells (`src-test/cells/`):

| Cell | Folders |
|------|---------|
| `ventas` | `sales`, `contacts`, `sales-purchases` |
| `compras` | `purchases`, `sales-purchases` |
| `almacenes` | `inventory`, `products` |
| `contabilidad` | `accounting` |
| `financiero` | `finance` |
| `localizacion` | `fiscal` |
| `plataforma` | `platform`, `system`, `dashboard`, `onboarding` |

`sales-purchases` holds the specs that exercise both sales and purchase documents, so it
runs with either cell. From `e2e/`:

```bash
npm run test:cell -- ventas                  # mocked + integration
npm run test:cell -- compras mock            # projects mocked + mocked-serial
npm run test:cell -- almacenes integration   # project integration
npm run test:cell -- ventas mock --list      # anything after the kind goes to Playwright
npm run test:cell -- --check                 # fails on a loose spec or a folder with no cell
```

A new spec goes in the folder of its cell, never loose in `tests/flows/`. A new folder must be
added to `CELLS` in `e2e/support/test-cell.mjs`; `scripts/__tests__/e2e-test-cell.test.js`
fails otherwise.

---

## Copilot Agent Navigation

The Etendo AI chat and its WebMCP tools are always on (ETP-6424): there is no
feature flag and no override to set. Current coverage is unit-level:

- `tools/app-shell/src/components/__tests__/CopilotContext.vitest.jsx` — history,
  conversation ids, agent actions and attachment cleanup when the panel closes.
- `tools/app-shell/src/components/webmcp/__tests__/WebMcpEtendoGoTools.vitest.jsx` —
  session token, endpoint, and that the chat tool opens the panel and sends the message.

The former `copilot-agent-navigation.mocked.spec.js` is not in the tree; a
Playwright spec for the browser half of the loop (a fabricated AI SDK UI-message
stream standing in for the BFF, asserting a `navigate_to` / `open_form` call
lands in the router) would have to be written anew. Whether the model *chooses*
to call a tool is not testable there.

If such a spec intercepts `/api/ai/chat`, keep two things apart: the test's
network mock (`page.route`) and the app's mock mode. `page.route` intercepts at the
network layer, so it only works when the server runs without `VITE_MOCK`.

- **The server must NOT run in mock mode.** ⚠️ In mock mode `App.jsx` patches
  `window.fetch` and sets the API base to `/api`, and `mockFetch.js` claims
  every URL starting with that prefix. The Copilot's endpoint is `/api/ai/chat`,
  so the mock answers it **in-page**: the request never reaches the network, no
  `page.route` can intercept it, and the chat silently does nothing — the input
  clears, the user message renders, and no POST is ever made. This also means
  **the agent chat does not work under `make dev-mock` at all**, which is worth
  remembering before debugging it there.

`login()` only seeds a token and intercepts `/sws/**` by URL, so it works
unchanged against a non-mock dev server.

## Etendo GO Contextual Selector Smoke

`e2e/tests/flows/etendogo-contextual-selectors.integration.spec.js` validates the non-MCP Etendo GO integration risk for contextual FK selectors. It is skipped by default because it requires a live Etendo backend, a loaded F&B dataset, and a JWT-capable test user.

Run it explicitly against local Etendo:

```bash
cd e2e
ETENDO_URL=http://localhost:8080/etendo npm run test:etendogo-contextual-selectors
```

The smoke gets a read JWT through `scripts/neo-token-groupadmin.sh` unless `E2E_ETENDOGO_JWT` is already set. It verifies that generated selector identifiers work at runtime for the highest-risk document contexts:

- sales/purchase partner address from selected business partner;
- sales/purchase price list from `isSOTrx`;
- sales/purchase tax from transaction side plus date;
- goods receipt/shipment partner address from selected business partner.

If this smoke fails because generated field-name selector URLs return `404 Field not found or not included`, track it under [ETP-4058](https://etendoproject.atlassian.net/browse/ETP-4058). That bug is intentionally separate from the integration-test scope: the test detects the runtime/generator contract mismatch, but the fix belongs to the Etendo GO / Schema Forge selector URL compatibility task.

---

## Purchase/Sales Full-Flow Integration Specs — Accounting Period Precondition

`purchase-order-full-flow.integration.spec.js` and `sales-quotation-full-flow.integration.spec.js` (both gated by `E2E_SALES_INTEGRATION=1`, real backend, no mocks) drive a document all the way through confirm/receipt/shipment/invoice actions for the test org (`GOOrg`, client `GOClient`). Those confirm calls require the current month's `c_periodcontrol` row to be **open** (`periodstatus='O'`) for the relevant doc base types (`SOO`, `POO`, `ARI`, `API`, `MMS`, `MMR`). `c_periodcontrol` rows default to `periodstatus='N'` (Never Opened) until manually opened from the Etendo UI — see `docs/etendo-ad/onboarding-gaps.md` §C2 for the full provisioning-gap background.

Without a guard, a closed period makes the backend silently reject the confirm call with `"The Period does not exist or it is not opened"`, and the test doesn't surface that at all — it just times out ~10s later waiting for an unrelated element (e.g. "Ver factura"), producing a confusing generic Playwright timeout instead of the real cause. This is exactly what happened while debugging ETP-4567 in a fresh environment. It also recurs on a seeded environment once the calendar rolls into a period nobody has opened yet (e.g. next year), so a guard that only fails fast would keep failing forever instead of just working.

Each of the 3 tests across those two spec files now calls `ensureOpenPeriod()` (from `e2e/tests/helpers/period-helpers.js`) as the very first statement in the test body, before any page navigation. It queries `c_periodcontrol`/`c_period`/`ad_org` (resolving `GOOrg` by name, never a hardcoded `AD_Org_ID`, reusing the same gradle.properties/env-var DB credential resolution as `cli/src/db.js`) and:

- **No-ops** for any requested doc base type that is already open for the period covering today.
- **Opens the period** for every requested doc base type that is not open (`periodstatus <> 'O'`): it flips `c_periodcontrol.periodstatus` to `'O'` (and `periodaction`/`openclose` accordingly) for exactly those doc base types, plus `c_period.openclose`, then lets the test proceed. This mirrors the Java-side `PeriodTestUtils.ensureOpenPeriod(Date)` used by the equivalent OBBaseTest integration coverage.
- **Throws a clear `Error`** — failing the test in well under a second — when a requested doc base type has **no `c_periodcontrol` row at all** for the current period. That's a genuine data-setup gap (see `docs/etendo-ad/onboarding-gaps.md` §C2) this helper will not paper over by inventing a row.
- **Skips with a `console.warn`** (does not fail the suite) when the DB query itself fails — e.g. running against a remote/deployed environment with no local Postgres access. This guard is a local-dev convenience, not a hard requirement.

See `e2e/tests/helpers/__tests__/period-helpers.test.js` for the guard's own unit tests (already-open no-op case, opens-closed-types case, missing-row throw case, DB-unreachable skip case).

---

## Document Creation Paths — `CREATION_PATHS` (ETP-5771)

A new document's header can reach the server before its first line in two ways, and every integration spec that creates a document must **name the path it takes**. The helpers live in `e2e/tests/helpers/purchase-helpers.js` (generic despite the file name):

| Helper | What it does |
|---|---|
| `CREATION_PATHS` | `['emptyState', 'save']`. `emptyState` is the real user flow: fill the header on `/<spec>/new` and go straight to an empty-lines action ("+ Añadir líneas", "Importar desde …"), which saves the header itself — no Guardar click. `save` clicks Guardar (`saveDraft`) first, then the same action on the saved record. |
| `leaveNewDocumentThroughEmptyLines(page, { spec, via, trigger? })` | Runs the chosen path from `/<spec>/new` and returns the saved record id. With `emptyState` it asserts the action is offered on the UNSAVED document and that clicking it moves to `/<spec>/<id>`. `trigger` defaults to "+ Añadir líneas"; pass an import button for the import paths. An unknown `via` throws. |
| `openFirstLineRow(page, { spec, via })` | The above, then waits for the inline-add row of the first line (re-clicking only if the click was lost to the redirect). For specs that fill the line themselves. |
| `createDraftWithFirstLine(page, { spec, via, ...line })` | `openFirstLineRow` plus committing the product line (`productName`, `productIndex`, `quantity`, as in `addProductLine`). |

Rules:

- **Declare the path explicitly** in every spec that creates a document. Most use `emptyState`; a minority keep `save` (today `purchase-order-full-flow`, `sales-quotation-full-flow`, `sales-order-return-rectificativa`, `printable-download-purchase`) so both paths stay covered.
- `addProductLine({ isFirst: true })` now **throws**. Add the first line with `createDraftWithFirstLine`; `addProductLine` is only for further lines through "+ Añadir línea".

Why: every spec used to save first, so nothing noticed that "+ Añadir líneas" never rendered on an unsaved sales order, sales invoice, purchase order or quotation — the header totals sat in `requiredHeaderFields` and `/defaults` returned them null.

`e2e/tests/flows/platform/new-movement-document-first-lines.integration.spec.js` covers the documents that had no from-scratch creation spec: goods shipment ("+ Añadir líneas" → the first product line persists), customer return ("Importar desde albarán" opens the shipment import) return to vendor ("Añadir desde Albarán" opens the receipt import) and goods receipt ("+ Añadir líneas" on a product with no stock confirms, and the next receipt does not prefill the on-hand stock as the quantity, ETP-4671), all without Guardar. Gated by `E2E_SALES_INTEGRATION=1`.

---

## NEO Batch Atomicity Contract (ETP-4793)

`e2e/tests/flows/platform/neo-batch-atomicity.integration.spec.js` validates a NEO Headless
backend contract directly against the `request` fixture (no browser UI): a persist-time failure
inside `/sws/neo/batch` must leave every earlier op durably rolled back (IMP-23). It checks the
database by re-fetching, not just the response, which no Java test does end to end. The header it
tries to write is tagged `E2E-ETP4793` and must not survive.

It needs the F&B dataset and runs in the full pipeline's integration job, gated by
`E2E_SALES_INTEGRATION=1`. Run it locally:

```bash
cd e2e
E2E_SALES_INTEGRATION=1 E2E_USE_MOCK=0 ETENDO_URL=http://localhost:8080/etendo npx playwright test \
  tests/flows/platform/neo-batch-atomicity.integration.spec.js --project=integration --no-deps
```

Like the contextual-selector smoke above, it gets a bearer JWT through
`scripts/neo-token-groupadmin.sh` unless `E2E_ETENDOGO_JWT` is already set.

---

## Paid Provisioning Failure Integration (ETP-5548)

`e2e/tests/flows/system/tenant-upgrade-provisioning-failure.integration.spec.js` runs in the
ordinary integration project through `scripts/run-e2e-full.sh`: the local
`make test-e2e-headless` run, and the pre-push only with `PRE_PUSH_INTEGRATION=1` (the pre-push
leaves integration specs to CI since ETP-5695). There the runner sets
`E2E_PROVISIONING_FAILURE=1`. Under Jenkins (detected by a non-empty `JENKINS_URL`) the runner
sets `E2E_PROVISIONING_FAILURE=0` and the spec self-skips, unless the job opts in with
`E2E_PROVISIONING_FAILURE=1`, as the develop → main cut does. On first run the backend fixture
(`POST /sws/go/dev/provisioning-failure-fixture`) provisions a whole dedicated pool tenant
synchronously, which takes minutes: the spec gives that request 240 s instead of the 15 s
`actionTimeout`, because a request the client abandons still completes on the backend and
leaves a reservation nobody can clean up. An explicit `E2E_PROVISIONING_FAILURE` value always
wins — export `E2E_PROVISIONING_FAILURE=1` to force the spec on, or `0` to skip it locally.
The spec creates a paid checkout through a local backend fixture, follows the real
`/upgrade?checkout=success` browser path, checks that the UI sends onboarding with the
same request ID, verifies the durable `provisioning_failed` state and visible recovery
control, then deletes the fixture checkout and returns its dedicated pool row to
`READY`. It never contacts Stripe or deletes an `AD_Client`.

The Etendo GO backend running behind the frontend must use the local runtime:

```properties
etendo.go.runtime.environment=local
```

This belongs in the properties read by the running Tomcat (or the equivalent JVM
system property/environment variable `ETGO_RUNTIME_ENVIRONMENT=local`). The fixture provisions or
reuses its own dedicated pool client; no client ID is configured in Playwright.
If the backend is missing this setup, the integration spec fails at fixture creation
with the HTTP status and response body instead of reporting a skipped test.

To run this spec alone with the same built frontend and real backend as the full
integration suite:

```bash
E2E_SUITE=integration \
E2E_FILES=tests/flows/system/tenant-upgrade-provisioning-failure.integration.spec.js \
make test-e2e-headless
```

For this spec, a targeted `E2E_FILES` run starts onboarding setup unless both
`E2E_USER` and `E2E_PASSWORD` are explicitly set. A complete explicit pair takes
priority over `e2e/.auth-credentials.json`; otherwise setup refreshes that file
before the fixture test. Setting only `E2E_USER` fails before the frontend build,
since the runner cannot safely pair it with its default password. This avoids
reusing an account from an older local database.
The fixture endpoint accepts requests only when the backend environment is `local`,
and the spec requires a local frontend `BASE_URL`.

The companion `.mocked.spec.js` validates the recovery control and same-token retry
without a live backend. The real integration spec stops after the failed attempt so
its fixture cleanup can restore the pooled client safely.

---

## Onboarding Register Integration Smoke

`e2e/tests/flows/onboarding-register.integration.spec.js` registers a real new user against a live Etendo GO backend, completes the profile step, selects the "Autónomo" business type, and verifies provisioning finishes and redirects to the dashboard. It also covers 5 corner cases (duplicate email, empty fields, invalid email format, empty profile name, and a mocked provisioning failure). The successful registration test is repeatable: `e2e/onboarding-accounts.json` contains a JSON count (`2` by default), and the test runs that same happy path sequentially for each account, writing `.auth-credentials-1.json`, `.auth-credentials-2.json`, and so on for downstream cross-tenant E2E setup. Set `E2E_ONBOARDING_ACCOUNT_COUNT` or `E2E_ONBOARDING_ACCOUNTS_FILE` to override it. It is skipped by default because it needs a live backend and performs real user/tenant provisioning — it is **not run by any CI job**; it is manual/on-demand only.

Run it explicitly:

```bash
make test-e2e-onboarding-integration
```

This sets `E2E_ONBOARDING_INTEGRATION=1` and runs only that spec file against `BASE_URL` (default
`http://localhost:3100`, i.e. `make dev`). Point it at another **front-end** origin with:

```bash
BASE_URL=http://localhost:4173 make test-e2e-onboarding-integration
```

`BASE_URL` must be an origin with no path. The spec navigates with `page.goto('/onboarding')`, and a
leading slash resolves against the origin alone — so a value carrying a context path (say
`http://localhost:8080/etendo/web/com.etendoerp.go`) silently becomes `http://localhost:8080/onboarding`
and every test dies on a Tomcat 404 page. If `BASE_URL` is exported in your shell from an earlier
run, `unset` it rather than guessing.

Each run creates a unique user (random suffix), so the test is repeatable without manual cleanup.

### Email sink — required since ETP-4798

Registration no longer lands on the profile step. It stops at a confirm-your-email wall, and the
only way past it is to follow the link the backend actually mailed. So this spec — and therefore
every `integration` spec that depends on it for a provisioned tenant — needs a mailbox the test can
read.

The welcome mail links to `/onboarding?loginToken=<token>`. `passEmailConfirmationWall` opens it and
clicks the button (`login-link-enter`), which confirms the address and signs in. Since ETP-6778 that
first confirmation also revokes every earlier session and drops the password set at registration,
so `registerTenantThroughOnboarding` sets it again (`POST /sws/go/change-password`) once the
dashboard is reached: downstream specs sign in with it.

`E2E_EMAIL_SINK=1` (now the default for the integration suite, both in `make
test-e2e-onboarding-integration` and in `scripts/run-e2e-full.sh`) starts the local sink at
`http://127.0.0.1:8025`. **That is only half the wiring.** Playwright starts the sink; it cannot
tell Etendo GO to deliver there. The instance under test must be pointed at it.

Edit the properties file **the running Tomcat actually reads**, which is not always the obvious one
— a SmartTomcat/IDE launch uses its own `catalina.base` and serves the webapp from a `docBase`
somewhere else entirely, so a stale `webapps/etendo/` copy can look right and be ignored. Find it:

```bash
PID=$(lsof -nP -iTCP:8080 -sTCP:LISTEN -t | head -1)
ps -ww -o command= -p "$PID" | tr ' ' '\n' | grep catalina.base
# then read the <Context docBase="..."> for the app under that base's conf/Catalina/localhost/
```

Set it there, and in `config/Openbravo.properties` too so the next build does not put the real
provider back:

```properties
etendo.go.email.provider.baseUrl=http\://127.0.0.1\:8025/send
etendo.go.email.provider.apiKey=e2e-only-secret
```

> **Local setup with Tomcat in Docker?** `127.0.0.1` is wrong there and fails silently — read the
> subsection below before setting this.

The API key must match `E2E_EMAIL_SINK_API_KEY` in `playwright.config.js`; the adapter sends it as
`x-api-key` and the sink rejects a mismatch with 401. `config/Openbravo.properties` is gitignored,
so this stays a local change. Same wiring the ETP-4894 invitation-email spec already needed — see
`artifacts/delivery-evidence/ETP-4894/README.md`.

Without it the mail goes to the real provider, the wall stays up with no readable inbox, and
`passEmailConfirmationWall` fails naming both remedies.

#### ⚠️ Local environment: with Tomcat in Docker, `127.0.0.1` is the WRONG address

The `127.0.0.1` above is only correct when Tomcat runs **on the host**. Playwright starts the sink
on the host, so from inside a Tomcat container `127.0.0.1:8025` is that container's own loopback —
nothing is listening there and every send dies with `java.net.ConnectException: Connection refused`.

**How to tell which case you are in.** Tomcat is dockerized when this property is `true` — it is
set in BOTH files and they must agree:

```properties
# gradle.properties  AND  config/Openbravo.properties
docker_com.etendoerp.tomcat=true
```

`true` (the usual local setup, container `etendo-tomcat-1`) → use the host alias instead:

```properties
etendo.go.email.provider.baseUrl=http\://host.docker.internal\:8025/send
etendo.go.email.provider.apiKey=e2e-only-secret
```

`false` (Tomcat on the host, e.g. a SmartTomcat/IDE launch) → keep `127.0.0.1`.

Verify it rather than assuming — one command, from inside the container, with the sink running:

```bash
docker exec etendo-tomcat-1 sh -c \
  'curl -s -o /dev/null -w "%{http_code}\n" --max-time 4 http://host.docker.internal:8025/health'
# 200 → reachable.  000 → wrong address (or the sink is not running).
```

**A green onboarding run does NOT prove the sink is wired.** This is the trap: with the address
wrong, `onboarding-register` still passes, because a failed send makes the backend drop the
verification token and fall through its own fail-open (see *The escape hatch* below) — the wall
never comes up, so nothing needs to read a mailbox. Only the specs that actually read the mail
(`user-invitation.email.integration.spec.js`) fail, and they fail with a bare
`Timed out waiting for custom to <address>`, which points at the sink and not at Tomcat.

Check the send status directly instead of inferring it from the suite:

```sql
SELECT created, contract_name, status FROM etgo_email_safety
WHERE record_type = 'AUDIT' ORDER BY created DESC LIMIT 10;
```

`SENT` means it left Etendo. `PROVIDER_FAILED` on every row means the provider URL is unreachable —
with `docker_com.etendoerp.tomcat=true`, suspect this section first. `etgo_invitation.status` tells
the same story per invitation (`DELIVERY_FAILED` vs `SENT`).

Changing the property needs a Tomcat restart to take effect.

**The escape hatch** is the backend's own fail-open: leave `etendo.go.email.provider.apiKey` or
`baseUrl` unset (or set `etendo.go.email.provider.enabled=false`) and the send fails, the backend
drops the verification token, the account is never gated and registration reaches the profile step
exactly as before ETP-4798. That unblocks a run at the cost of leaving the gate untested — fine for
an unrelated debugging pass, not for validating this feature.

**Retries:** `reuseExistingServer` is off under `CI=true`, which `run-e2e-full.sh` sets. If a
Playwright-managed sink exits between retries and leaves port 8025 held, start the sink yourself
(`node e2e/support/email-sink.mjs`) and re-run with `E2E_EMAIL_SINK=0`.

---

## Financial Account Integration Specs (`E2E_FINANCE_INTEGRATION`)

Financial-account flows that need a live backend are gated by the **domain-level** flag
`E2E_FINANCE_INTEGRATION=1` (same shape as `E2E_SALES_INTEGRATION`, which covers five
sales/purchase document specs). `scripts/run-e2e-full.sh` exports it for the integration suite, so
`make test-e2e-headless` and `.githooks/pre-push` pick these specs up automatically. New
financial-account integration specs should reuse this flag rather than adding a per-feature one.

Current spec:

| Spec | Covers |
|---|---|
| `financial-account-cash-close.integration.spec.js` | Cash close (ETP-4795). **Case 1: happy path** — create a cash account → create and confirm a sales invoice → collect it in cash into that account → tick the resulting movement, declare the calculated balance, confirm the close → verify the reconciliation is processed and the balance carried forward |

Cash close cases are numbered (`test('Case N: …')`, same convention as `assets.integration.spec.js`)
and live in that one file. The number is a stable reference used in review and QA notes, so add new
cases at the end and **never renumber an existing one**. The spec's own docblock lists the cases
worth adding next.

Run only this spec against local Etendo:

```bash
E2E_SUITE=integration E2E_FILES=tests/flows/financial-account-cash-close.integration.spec.js make test-e2e-headless
```

`E2E_FILES` implies `--no-deps` — the `onboarding-setup` project does **not** run, so it needs either
an existing `e2e/.auth-credentials.json` or `E2E_USER` + `E2E_PASSWORD`.

**The cash close spec creates its own account (`Caja E2E <timestamp>`) rather than using the seeded
`Caja`**, and is therefore repeatable against the same tenant — it never consumes shared seed data.
That is also what makes its arithmetic exact: a brand-new drawer opens at 0 with zero movements, so
after collecting one invoice the pending list holds exactly one movement of a known amount. The
chain through the invoice is deliberate — it is the real way a movement lands in a cash drawer (Core
writes the `FIN_FinaccTransaction` when the payment is processed), and it exercises the account
wizard's own contract on the way: `FinancialAccountSupport` auto-assigns the Efectivo payment method
to every type-`C` account on creation, which is what makes the account collectable in cash at all.
A **sales** invoice specifically, so the collection is money coming IN and the drawer ends on a
positive counted balance — a purchase payment would leave the only movement as an outflow and the
balanced close would have to declare a negative balance.

Because it spans four windows, its timeout is 600s (not the 300s the other integration specs use).

### Master-data fixtures — a fresh tenant seeds almost nothing (ETP-5079)

ETP-5079 emptied several GOClient onboarding dataset files, so a freshly onboarded tenant has **no
products, no business partners, no financial accounts and no account/payment-method links** (the
tables are still in `OnboardingDatasetDefinition.INCLUDED_TABLES`; their XML is now `<data></data>`).
An integration spec must therefore provision every piece of master data it needs, through the
idempotent `ensure*` helpers — never by picking "whatever row happens to be first", and never by
relying on another spec having run before it. The `integration` project runs `workers: 1` in
alphabetical file order, which is exactly what let those implicit dependencies hide: `f`-named specs
were silently seeding the `p`-named ones and vice versa.

| Helper | File | Provides |
|---|---|---|
| `ensureProductSetup(page, fixture)` | `tests/helpers/product-helpers.js` | A priced product (`E2E-ALPHA` / `E2E-BETA`) |
| `ensureVendorSetup(page, { navigateTo })` | `tests/helpers/purchase-helpers.js` | The `E2E Vendor Fixture` contact — flagged both customer and vendor, with an address and PO payment terms/method |
| `ensureFinancialAccountSetup(page)` | `tests/helpers/financial-account-helpers.js` | A cash account, and through it the `FIN_FINACC_PAYMENTMETHOD` link every payment-method selector needs |
| `ensureSecondaryWarehouse(page)` | `tests/helpers/warehouse-helpers.js` | A second warehouse (`E2E-WH2`) |
| `ensureOpenPeriod()` | `tests/helpers/period-helpers.js` | An open `c_periodcontrol` for the doc base types being confirmed |

The financial-account one is the least obvious and the easiest to re-break. The payment-method
fields on a business partner (`PO_Paymentmethod_ID`, `FIN_Paymentmethod_ID`) and on an invoice
(`C_Invoice.FIN_Paymentmethod_ID`) are governed by AD validation rules that are `EXISTS` checks over
the **link** table `FIN_FinAcc_PaymentMethod`, not over the `FIN_PaymentMethod` masters — so with
zero financial accounts every one of those selectors is empty even though the four payment-method
masters are seeded. NEO exposes no route to the link table (the `financial-account` spec's
`paymentMethod` entity is `ISINCLUDED=N`), so the helper creates a type-`C` account instead and
relies on `FinancialAccountHandler#afterHandle` → `FinancialAccountSupport.assignDefaultPaymentMethods`
to write the link, then re-probes the selector to verify it actually landed (that hook is
best-effort and swallows its own failures). `ensureVendorSetup` calls it automatically; call it
directly from any spec that needs a payment method without needing a vendor.

**`ISPOST=Y` on an `ETGO_SF_ENTITY` row does not mean the entity is routable** — `NeoServlet#findEntity`
filters on `ISINCLUDED` first, so a non-included entity answers `404 Entity not found in spec`, not
`405`. Always check `ISINCLUDED` in
`com.etendoerp.go/src-db/database/sourcedata/ETGO_SF_ENTITY.xml` before writing a `page.request`
call against a new entity.

The spec asserts on the **backend payloads captured from the app's own requests**
(`waitForResponse` → `response.data`), never on formatted currency read out of the DOM: the money
formatting is already covered by `cashCloseMath.test.js`, and re-parsing `1.234,56 €` in an E2E spec
only buys locale brittleness. The two UI-level assertions about the arithmetic are deliberately
boolean — `cash-close-unbalanced-note` before declaring, `cash-close-balanced-pill` after — which is
what proves the live recalculation without pinning a number to a locale.

---

## Organization Save — Two-Entity Write

The "Organización" screen (`/organization`) is the only screen that writes **two entities in
one save** — `AD_Org` (spec entity `organization`) and `AD_OrgInfo` (spec entity
`information`), which in Etendo **share the same primary key value**. That combination made it
the first screen to reproduce the two chained defects fixed under ETP-5112. The client half is
guarded by `organization-save.mocked.spec.js`, which runs in CI: each PATCH carries the `updated`
token **its own** GET returned, and the two PATCHes are serialized. The server half (the token is
required, a stale record is refused) is covered by the Java tests of `NeoCrudHandler` in
com.etendoerp.go.

What they protect:

- **Bug 1 — 400 `missing_updated`.** ETP-5073 made the backend require the record's `updated`
  optimistic-locking token. Only `useEntity` remembered it, so panels reading with `apiFetch`
  directly patched without one. Fixed centrally in `@etendo-ai/app-shell-core`
  (`auth/api.js` harvests the token on every GET).
- **Bug 1b — the token cache must be keyed by `(entity, id)`, not by `id`.** Because `AD_Org`
  and `AD_OrgInfo` share the id, an id-only cache let the second GET clobber the first record's
  token and one PATCH went out with the other record's version. The mocked spec returns two
  deliberately different tokens under the same id and asserts they are never crossed.
- **Bug 2 — 500 false concurrency conflict.** With the token fixed, the two PATCHes (then fired
  with `Promise.all`) landed on two Tomcat threads in the same millisecond, and core's
  `JsonToDataConverter` parsed `updated` through a `private final static SimpleDateFormat`,
  which is not thread-safe. One write came back 500 with "The record you are saving has already
  been changed by another user" against a record nobody else had touched. Fixed in
  `useOrganizationData.js` by awaiting the two PATCHes in sequence. Core itself no longer shares
  the formatter across threads since ETP-6713.

**The non-overlap test asserts non-overlap, not arrival order.** `Promise.all` also dispatches
in order, so an order-only assertion would pass against the exact bug. The mocked spec holds the
first PATCH open for 150ms inside the route handler and asserts the second one *starts* after
the first one *finished*. Copy that shape for any other screen that writes more than one entity.

Run the mocked spec (no backend needed):

```bash
cd e2e && npx playwright test tests/flows/system/organization-save.mocked.spec.js --project=mocked
```

---

## Custom Fields — the `@custom-fields` integration specs (ETP-6592)

Four live-backend specs close KR3.2 (custom fields without development). All carry `{ tag: '@custom-fields' }`,
log in as the tenant admin (`E2E_USER`/`E2E_PASSWORD`, else `.auth-credentials.json`) and **seed everything they
need** through `e2e/tests/helpers/custom-fields-helpers.js`, so they run in any order on a fresh tenant:

| Spec | Covers | Runs when |
|---|---|---|
| `platform/custom-fields.integration.spec.js` | Settings lists exactly the windows whose generated contract opts into `window.customFields` (`settingsWindowSpecs` reads `artifacts/<spec>/contract.json`; 25 today) and none of `payment-term`, `return-from-customer`, `return-to-vendor` (a field created on `payment-term` through the API neither shows nor breaks the page); Settings creates the four types (text, number, date, list with options); a contact keeps one value of each type after a reload; a draft sales order keeps them and, once confirmed, shows them read-only with `custom-fields-locked-hint` and the server refuses a write (422); the list shows `cf:` columns from the column chooser, filters with two AND conditions (number `greaterThan`, text `iContains`) and sorts asc/desc on the number and the text column; the grid's backend filters by a date and a list column (AND) and sorts by the date both ways; a processed payment-in and a completed purchase order show their fields read-only and refuse a write (422); a cash and a bank financial account show the tab (last in the account's own tab strip) and keep a value after a reload; a smoke per target window (28: the tab appears on an editable record and a text value saves and reloads; `payment-term`, `return-from-customer` and `return-to-vendor` have no tab, so they save and re-read through the record API) | flag on (skips otherwise) |
| `platform/custom-fields-mandatory.integration.spec.js` | a mandatory text field refuses confirming a sales order (`422`, `ETGO_CustomFieldMandatoryMissing`, the field name shown in the UI); emptied again on the draft, the tab's save is refused too (`ETGO_CustomFieldMandatory`, the server's sentence naming the field shown); filled from the tab, the order completes | flag on; serial and isolated |
| `platform/custom-fields-negative.integration.spec.js` | flag on: `dataType` `X`/`R` refused (`ETGO_CustomFieldUnsupportedType`) and nothing stored; a non-admin (invited user, Sales template role) has no menu entry, `/custom-fields` shows `CustomFieldsSettingsPage__noAccess` with no `attribute-definition` request, and the backend answers 403; a second client sees none of the fields, `GET` of the definition id or of the record answers no row (NEO answers an unreadable id like a missing one: 200, empty `data`) and `PATCH` of the value id answers 404. Flag off: no menu entry, no tab (a contact, and a financial account's own detail), no `cf:` column, and `attribute-definition` and `attrGrid` answer `403 feature_disabled` | each block skips in the other flag state |
| `sales/custom-fields-manual-role.integration.spec.js` | the record tab for a **manual role** (reaches Contacts and Sales Order, not Settings): a contact value saves through `/sws/neo/contacts/...?attrValues=true` and survives a reload, a completed sales order is read-only with the locked hint, and neither sends a request to `attribute-definition` | flag on |

**Sales-order completion lock.** While the mandatory definition is active the backend refuses every sales-order
completion, so the mandatory spec holds a machine-wide lock (`withSalesOrderCompletionLock`, an atomic `mkdir` in
the OS temp dir) for its whole test and its cleanup, and every other custom-fields completion (`completeSalesOrder`,
the main spec's sales-order case) takes the same lock: the two never overlap, with any number of workers. The lock
directory holds its owner's pid, so a lock left by a killed run is taken over at once (the pid is gone), or after
10 minutes when no pid can be read; a waiter gives up after 9 minutes with the lock path in the error. A spec
outside `@custom-fields` that completes sales orders does not take it, so a local run of the whole integration
project with the flag on should keep `workers: 1` (the project's default).

**What the helper seeds and cleans.** Definitions are keyed by an `e2e_` code: `ensureCustomField` finds one by code
and brings it back to the requested shape (active, list options present, **never mandatory** unless the caller
passes `mandatory: true`, which only the mandatory spec does); `removeCustomField` clears `mandatory`, then deletes
the definition when `valueCount` is 0 and deactivates it otherwise (the backend refuses deleting one in use). An
editable record comes from `ensureEditableRecord`: an existing one whose `_customFieldsEditable` is true, else a new
draft cloned from a record of the window (or of the window sharing its table: quotations from orders, returns from
orders and shipments), else a minimal master record; a field the backend refuses on that `POST` (a reference the
window does not offer, a read-only column) is dropped and the `POST` retried. A completable sales order is cloned
the same way from an existing order and line (`createDraftSalesOrderWithLine`); a tenant with none skips that case.

**Users and clients.** The non-admin and the manual role are a real invited user (`invited-user-helpers.js`): the
admin creates the AD_User, composes the Sales template role onto it and the invitee accepts the mailed invitation;
teardown deactivates the AD_User. Client B is `.auth-credentials-2.json` (the second account the onboarding setup
registers) when it still logs in, else a tenant registered through `registerTenantThroughOnboarding`
(`onboarding-helpers.js`, the same flow `onboarding-register.integration.spec.js` drives). Both need the **email
sink** (`E2E_EMAIL_SINK=1`, backend pointed at it); without it those cases skip with the reason.

```bash
cd e2e
CI=1 E2E_USE_MOCK=0 E2E_EMAIL_SINK=1 BASE_URL=http://localhost:3104 E2E_USER=<admin> E2E_PASSWORD=<password> \
  npx playwright test --project=integration --grep @custom-fields
```

`CI=1` runs headless (`playwright.config.js` is headed outside CI) and also turns on `forbidOnly` and one retry
(`E2E_RETRIES=0` to disable it); drop it to watch the run. `make test-e2e-headless` sets it already.

> **Failure output holds the password — delete it.** When a test fails, Playwright's output in
> `e2e/test-results/` (page snapshots, traces, videos of the login step) and the HTML report in
> `artifacts/e2e-report/` can contain the password as typed into the login form. Both folders are
> git-ignored, but never attach, upload or share them from such a run: delete them afterwards
> (from the repo root: `rm -rf e2e/test-results artifacts/e2e-report`).

---

## Custom Fields With the Flags On — the `@custom-fields` CI pass (ETP-6592)

CI's environment has every flag off, so the integration suite only proves custom fields are inert.
The full pipeline (`.github/workflows/full-pipeline.yml` here, `full-pipeline-pilot.yml` in
com.etendoerp.go) adds a second pass to its `integration` job, gated like the `public-api` job:

- **When:** on a PR into main whose diff touches custom fields, and always on a push to main or a
  dispatch. It runs after the flag-off pass, even when that one failed. A PR matches on any path
  naming custom fields (`custom-?fields?`, case-insensitive) or on the explicit `CF_PATHS` list next to
  the regex in each workflow, for files that change custom fields without naming them:
  - SF (outside `docs/`): contract-ui `DetailView.jsx`, `detailViewHelpers.jsx` and
    `DetailTabStrip.jsx` (they mount the tab), contract-ui `ListView.jsx`, `hooks/useEntity.js` and
    `windows/WindowLoader.jsx` (the list columns), `windows/custom/financial-account/` `index.jsx` and
    `DetailTabs.jsx` (its own `DetailTabs`), and the e2e helpers `invited-user-helpers.js` and `onboarding-helpers.js`.
  - GO (outside `docs/` and `src-test/`): `attributes/`, the `ETGO_ATTR_*` tables, and the `attrValues`
    read/write chain in `schemaforge/` (`NeoCrudHandler`, `NeoWritePreflight`, `NeoServletSupport`,
    the list and write contributor classes, `NeoContributorDiscovery`, and the
    `AttributeDefinitionReadHandler` and `AttributeValueHandler` handlers).
  A new file in that chain that does not name custom fields must be added to the list.
- **How:** Tomcat restarts with `ETGO_FLAG_CUSTOM_FIELDS=true` (the backend flag, read at start), the
  bundle is rebuilt with `VITE_FEATURE_FLAGS='{"grid-column-views":true}'` (a frontend flag, baked at
  build time; the custom-field grid columns need it) and `make test-e2e-headless` runs with
  `E2E_GREP=@custom-fields`, which `scripts/run-e2e-full.sh` passes to Playwright as `--grep`.
  `onboarding-setup` is a dependency project, so it still runs and registers the pass's own tenant.
- **What the specs see:** `E2E_CUSTOM_FIELDS_FLAG=on` and `E2E_GRID_COLUMN_VIEWS_FLAG=on`. A spec that
  must run only with the feature on reads them; a spec without the `@custom-fields` tag never runs in
  this pass.
- **Report:** the artifact `playwright-report-integration-custom-fields`; the first pass's Tomcat
  output is kept as `tomcat-custom-fields-off.log` in `local-env-logs`.

The public API suite gets custom fields on in its existing flag-on restart (together with
`structured-address-for-sepa`), so the flag-on cases of `gateway/e2e/custom-fields.e2e.ts` and
`custom-fields-mandatory.serial.ts` run in its second run and skip in the first.

Tag a spec with `{ tag: '@custom-fields' }` (or `@custom-fields` in its title) to put it in the pass.
Locally:

```bash
ETGO_FLAG_CUSTOM_FIELDS=true local-env start --tomcat   # or etendo.go.flags.custom-fields=true
VITE_FEATURE_FLAGS='{"grid-column-views":true}' E2E_SUITE=integration E2E_GREP=@custom-fields \
  E2E_CUSTOM_FIELDS_FLAG=on E2E_GRID_COLUMN_VIEWS_FLAG=on make test-e2e-headless
```

Feature PRs into develop do not run it: the mini pipeline has no backend, as for the public API suite.

## Per-Record Write Serialisation — the `openOnArrival` pattern (ETP-5255)

Four panels wrote one record from two independent UI triggers and let the two writes overlap.
Etendo's optimistic lock is per RECORD: a write must echo the `updated` token it read, and
`apiFetch` injects the remembered one from a cache that is only refreshed by a *response*. Two
overlapping writes to one record therefore both carry the token the first is about to consume, and
the server refuses the second with a 409 `stale_record` against a record nobody else touched.

One mocked spec guards it, `e2e/tests/flows/platform/single-flight-writes.mocked.spec.js`, with one
case per panel (a `CASES` entry each; to guard a fifth panel add an entry, do not copy the mock and
journal):

| Case | Panel | The two triggers on one record |
|---|---|---|
| Amortization — lines | `AmortizationLinesTable` | percentage `onBlur` + amount `onBlur` (four triggers exist; two are enough) |
| Product — tariff prices | `ProductPriceBar` | the row's two `PriceStepper`s, `standardPrice` and `listPrice` |
| Contacts — credit limit | `ContactsFinancialPanel` | two commits of `creditLimit` (only one field persists today) |
| Modelo 303 — manual data | `FmModel303Page` | an explicit Guardar, then Calcular while its PUT is still open (there is no autosave since ETP-5338) |

### Assert non-overlap, never arrival order

**An order-only assertion passes against the exact bug.** Anything that dispatches two writes also
dispatches them in order — `Promise.all` does, and so did every one of the four broken panels. The
property under test is that the second write *starts* only after the first one *finished*.

The route handler holds each write open and records, per request, **how many earlier writes were
still unanswered when this one arrived**:

```js
const entry = {
  body, startedAt: Date.now(), finishedAt: null,
  openOnArrival: journal.writes.filter((w) => w.finishedAt == null).length,
};
journal.writes.push(entry);            // appended on ARRIVAL, not on response
if (holdMs > 0) await new Promise((r) => { setTimeout(r, holdMs); });
entry.finishedAt = Date.now();
```

Then:

- **serialised:** `expect(second.openOnArrival).toBe(0)`
- **still parallel (different records):** `expect(writeB.openOnArrival).toBeGreaterThanOrEqual(1)`

`openOnArrival` is measured at arrival and is therefore stable; comparing timestamps *after* the
test finishes is not — by then the first write has usually closed, so `writeB.startedAt <
writeA.finishedAt` reads as "no overlap" for a genuinely concurrent pair. Keep the timestamp
comparison as a secondary assertion and a good failure message, not as the primary one.

Two things the pattern depends on:

- **Append the journal entry on arrival, with `finishedAt: null`.** Appending after the response
  makes an in-flight write invisible, so a test cannot act "while the first one is open".
- **`holdMs` must exceed the panel's own debounce.** Otherwise the second commit lands after the
  first write already closed and there is nothing to observe. 400ms stepper → hold 800ms+;
  800ms autosave → hold 2500ms.

### Always include the "different records stay parallel" test

It is the guard against closing the race by serialising *everything*, which would turn the fix
into a latency regression. It is also the assertion with the most teeth: reverting the queue's key
from `recordId` to `fieldKey` leaves the non-overlap tests green (see below) but breaks these two
immediately — two rows editing the same field collapse onto one key and one row's write is lost.

### Where the guarantee actually lives (and what that costs the tests)

There are two layers, and they were fixed in that order:

1. **The panel:** `tools/app-shell/src/hooks/useRecordWriteQueue.js` serialises per record and
   coalesces a mid-flight edit (last value wins per field, edits to different fields all survive,
   a refusal discards what was queued behind it).
2. **The transport:** `@etendo-ai/app-shell-core` (`auth/api.js`) serialises versioned writes
   per `(canonical entity, id)` and awaits the version harvest before releasing the next write.
   Layer 1 alone did NOT close the defect — it stopped the overlap but the replay still went out
   with the consumed token, because the harvest (`res.clone().json().then(remember)`) was a
   floating promise the queue's `finally` outran. That reproduced 12/12 at `--workers=1` and passed
   about once in 30 runs under load, i.e. an intermittent 409.

Consequence worth knowing before you trust a green run: **with layer 2 in place, a mutation that
breaks layer 1's single-flight no longer turns the non-overlap tests red** — `apiFetch` catches it.
Measured: reverting the hook's key to `fieldKey` fails only the two parallelism tests; bypassing a
panel's queue entirely fails nothing. What still discriminates per layer is:

| Mutation | Red |
|---|---|
| hook key `recordId` → `fieldKey` | the two parallelism tests |
| `auth/api.js` reverted (no serialisation, floating harvest) | the three token tests |
| amortization's `if (!res.ok)` removed (silent refusal) | the error-toast test |

So when you add a panel to this family, mutate the layer you mean to cover and confirm the red
before believing the green. A test nobody has seen fail is not a regression test — that is the
mistake that produced this whole class of bugs (class D of
`docs/plans/2026-09-10-stale-record-defect-detection-plan.md`).

### Missing `data-testid`s these specs had to route around

None of these were patched from a spec (tests do not edit production code), so they are still
worth fixing at the component level:

- `AmortizationLinesTable`: the percentage/amount inputs share the non-unique `field-number` testid
  and the row's edit pencil has none — located by that testid in DOM order scoped to
  `[data-row-id]`, and by `aria-label`.
- `ProductPriceBar`: both `PriceStepper`s of a row share one codemod-generated testid and their
  `−`/`+` buttons have none — reached by XPath sibling from the numeric input, with the row
  anchored on `price-delete-{row.id}`.
- `ContactsFinancialPanel`: `CreditLimitStepper` destructures its props and never spreads them, so
  its testid never reaches the DOM — located from its label via `xpath=../..`.
- `DetailView`'s primary tabs (`renderPrimaryTabButtons`) emit no testid — reached by translated
  label.
- 303 identification checkboxes share one testid. Note the shared `Checkbox` renders its `<input>`
  `sr-only`, so **click the `<label>`, not the input** — clicking the input fails actionability
  with "…intercepts pointer events" until it times out. `.check()` / `toBeChecked()` on that label
  testid work (Playwright retargets a label to its control), so the dynamic reports' checkbox testids
  (`DynamicReportPanel__toggle-*`, `__list-*`) are driven that way.
- **Dynamic report selects** (`ReportSelect`, ETP-6594) are Radix selects, not `<select>`: pick with
  `chooseReportOption(page, testId, value)` from `e2e/tests/helpers/selectors.js` (opens the trigger, clicks
  `<testId>-option-<value>`; `''` is `__empty__`) and assert with `toHaveAttribute('data-value', value)` on the
  trigger, never `selectOption` / `toHaveValue`. Vitest mocks `@/components/ui/select` with
  `src/test/nativeSelectMock.jsx` and keeps `fireEvent.change`.

---

## Report Adjust Benchmark (`benchmark` project, ETP-6490)

Not a test: a manual measurement for idea #20 (KPIs `eng_report_adjust_time_reduction` and
`eng_report_adjust_clicks_saved` in etendo-kpis). `e2e/tests/benchmarks/report-adjust.bench.spec.js` opens
and adjusts Profit & Loss, Balance Sheet and Trial Balance in the old viewer (parameters + "Generar") and in
the interactive view, against a real backend and a seeded tenant, and appends one NDJSON line per run. The
`benchmark` project matches only `*.bench.spec.js`, and `integration` ignores them, so no CI run picks it up.
Without its `BENCH_*` env the spec skips itself.

```bash
# 1. One seeded demo tenant per company (a fresh `onboarding-setup` tenant, its credentials copied to
#    e2e/.auth-credentials-bench-<company>.json, then restore the shared e2e/.auth-credentials.json)
node scripts/bench/seed-accounting.mjs --credentials e2e/.auth-credentials-bench-large.json --target-rows 5900
node scripts/bench/seed-accounting.mjs --credentials e2e/.auth-credentials-bench-small.json \
  --target-rows 150 --sales-invoices 20 --purchase-invoices 10
# 2. Measure: old viewer for every company, then the new view (~1 h with 10 reps)
scripts/bench/report-adjust.sh --company large=e2e/.auth-credentials-bench-large.json \
  --company small=e2e/.auth-credentials-bench-small.json
# 3. Load the result in etendo-kpis
npm run report-benchmark:load -- <etendo_schema_forge>/e2e/.bench/report-adjust-<date>.ndjson
```

- **Seeder** (`scripts/bench/seed-accounting.mjs`, API only through NEO): creates the previous fiscal year
  and opens its periods, then customers, vendors, products, sales and purchase invoices and GL journals,
  completed and posted, until about `--target-rows` `fact_acct` rows. Deterministic (`--seed`). Journals
  carry no business partner, so runs stay comparable with the earlier ones (NEO accepts any partner since ETP-6510).
- **Runner** (`scripts/bench/report-adjust.sh`): starts its own Vite on **:5173** (the backend's CORS
  allowlist only admits 3000/3100/4173/5173 locally; another port fails the login with *Origin not
  allowed*) with its own dependency cache (`scripts/bench/vite.bench.config.mjs`), so a running
  `make dev` on :3100 is not disturbed. The dynamic-report flags are fixed at Vite start, so it runs the
  old phase with both flags off and the new phase with both on. Output: `e2e/.bench/report-adjust-<date>.ndjson`
  (gitignored; a Vite log goes next to it). Options: `--company <name>=<credentials.json>` (repeatable,
  required), `--reps N` (default 10, must be a positive integer or the script exits before starting Vite) and
  `--out <file>`. `BENCH_REPORTS` / `BENCH_SCENARIOS` (comma lists) narrow a run of the spec.
- **Rules:** a click, an option pick, a select change or a committing key press is one action;
  a Radix select change (`a.choose`, open + pick = 2 clicks) still counts as **one** logical action;
  typing is free. Time runs from the first action to the data on screen (the old viewer's `/render` answer
  plus iframe rows; the new view's `DynamicReportView__loading` indicator hidden again and rows on screen, or the table's own change for account level
  and comparison, which send no query). 10 measured runs plus a discarded warm-up per cell. It is machine
  time: a person's reading and deciding is not in it.
- **Scenarios:** opening, period, business partner, account level, comparison. No organization scenario
  (one org per GO tenant, so the new view hides it) and no comparison on the Trial Balance (only the
  interactive view offers it).
- The old viewer's sidebar has `data-testid`s for this: `ReportSidebar__param-<name>`,
  `ReportSidebar__section-<id>`, `ReportSidebar__run`, and `PopupMultiSelector__open|option|confirm`
  (shared with the new view's `DynamicReportPanel__picker-<name>`, which wraps the picker). The new view is
  driven through `DynamicReportPanel__year|shortcut-quarter|level|compare` and read through
  `DynamicReportView`, `DynamicReportView__loading`, `DynamicReportTable` and `DynamicReportTable__row|variation`.

## Deployed MCP OAuth2 Smoke

`e2e/tests/flows/mcp-oauth-pkce.smoke.spec.js` validates the public MCP/OAuth integration after deploy. It models the browser flow started by `opencode mcp auth etendo`: clean session, OAuth authorize URL, login, requested permissions, explicit authorization, local callback, and PKCE token exchange. The UI preserves the original `/authorize?...` URL through onboarding with a local-only `returnTo` parameter, then resumes the authorization screen after environment login. It is skipped by default because it targets a deployed environment, uses real smoke credentials, can create an OAuth client through DCR, and binds a local callback server.

Run it explicitly:

```bash
cd e2e
npm run test:mcp-oauth-smoke
```

Before running, export or otherwise provide `E2E_MCP_OAUTH_SMOKE=1`, `E2E_MCP_SMOKE_USER`, `E2E_MCP_SMOKE_PASSWORD`, and `E2E_MCP_OAUTH_CLIENT_ID` in the shell or CI environment.

Use DCR instead of a pre-created client when the environment allows dynamic registration:

```bash
cd e2e
npm run test:mcp-oauth-smoke
```

For DCR, provide `E2E_MCP_OAUTH_SMOKE=1`, `E2E_MCP_SMOKE_USER`, `E2E_MCP_SMOKE_PASSWORD`, and `E2E_MCP_OAUTH_ENABLE_DCR=1` in the shell or CI environment.

If DCR creates the client but `/etendo/oauth2/authorize` returns `invalid_scope`, the environment is not granting the requested MCP scopes to dynamically registered clients. In that case, create a client from the OAuth2 Clients administration page with a System Administrator role, enable `neo:read`, `neo:write`, `neo:process`, `neo:report`, and `neo:*`, then pass its id through `E2E_MCP_OAUTH_CLIENT_ID`.

Configuration variables:

| Variable | Default | Purpose |
|----------|---------|---------|
| `E2E_MCP_PUBLIC_BASE_URL` | `https://go.experimental.etendo.cloud` | Public viewer origin used for discovery checks |
| `E2E_MCP_RESOURCE` | `${E2E_MCP_PUBLIC_BASE_URL}/mcp` | Expected protected resource value |
| `E2E_MCP_ENDPOINT` | `${E2E_MCP_PUBLIC_BASE_URL}/mcp` | MCP endpoint used for the WAF/method smoke |
| `E2E_MCP_OAUTH_AUTHORIZE_URL` | `${E2E_MCP_PUBLIC_BASE_URL}/etendo/oauth2/authorize` | Backend authorization endpoint |
| `E2E_MCP_OAUTH_TOKEN_URL` | `${E2E_MCP_PUBLIC_BASE_URL}/etendo/oauth2/token` | Token endpoint for the PKCE exchange |
| `E2E_MCP_OAUTH_REGISTRATION_URL` | `${E2E_MCP_PUBLIC_BASE_URL}/etendo/oauth2/register` | DCR endpoint |
| `E2E_MCP_OAUTH_SCOPES` | `etendo:read etendo:write etendo:process etendo:report etendo:*` | Requested MCP scopes |
| `E2E_MCP_OAUTH_CLIENT_ID` | none | Existing OAuth client ID |
| `E2E_MCP_OAUTH_CLIENT_SECRET` | none | Optional client secret |
| `E2E_MCP_OAUTH_TOKEN_AUTH_METHOD` | `client_secret_post` | Use `client_secret_basic`, `client_secret_post`, or `none` |
| `E2E_MCP_OAUTH_ENABLE_DCR` | `0` | Set to `1` to create a client dynamically |
| `E2E_MCP_OAUTH_DCR_INITIAL_ACCESS_TOKEN` | none | Optional bearer token for protected DCR |
| `E2E_MCP_OAUTH_REDIRECT_URI` | local random port | Fixed callback URI when the client requires one; must use `127.0.0.1`, `localhost`, or `[::1]`, include an explicit port, and use the callback path registered for the client |

The smoke performs these checks:

1. `/.well-known/oauth-authorization-server` returns JSON with public HTTPS URLs.
2. `/.well-known/oauth-protected-resource` returns JSON with the expected MCP resource.
3. `POST /mcp` is not blocked by CloudFront/WAF as a method-level `403`.
4. An unauthenticated authorization request does not resolve to only the Vite/PWA shell.
5. The user reaches the standard login flow, logs in, returns to OAuth with the original parameters, sees the requested permissions prompt, explicitly authorizes access, receives `code` and `state`, and exchanges the code for an `access_token` with PKCE.

The app service worker must not serve `index.html` for backend or metadata navigations. `tools/app-shell/vite.config.js` keeps `/etendo/*`, `/mcp`, and `/.well-known/*` in the Workbox navigation fallback denylist while leaving `/authorize` as a SPA route.

After deploying a service worker or routing change, invalidate CloudFront for `/sw.js`, `/registerSW.js`, `/index.html`, and `/assets/*`. For one local browser session, close and reopen the browser or unregister the existing service worker before retrying MCP authorization.

---

## Method 1: Record a Flow (Recommended for new tests)

The fastest way to create a test. You interact with the app in a real browser, and Playwright records every action as code. Then Claude takes that recording and turns it into a proper test with assertions and validations.

### How it works

```
1. You: "I want a test for creating a goods receipt"
2. Claude: runs make test-e2e-record
3. You: interact with the browser (login, navigate, click, fill forms)
4. You: close the browser when done
5. Claude: reads the recorded code from e2e/recordings/
6. Claude: transforms it into a proper test with:
   - login() + switchContext() helpers
   - Role-based selectors (getByRole) instead of brittle CSS
   - Assertions and validations for each step
   - Error handling and proper structure
7. You: review and approve
```

### Step by step

**1. Start the dev server** (keep it running):
```bash
make dev
```

**2. Start the recorder:**
```bash
make test-e2e-record
```

This opens two windows:
- A **browser** where you perform actions normally
- A **Playwright Inspector** panel showing the generated code in real time

**3. Perform the flow:**
- Log in (admin/admin)
- Switch role/org if needed
- Navigate to the window
- Do what you want to test (create a record, search, edit, delete, etc.)
- Close the browser when done

**4. The recorded code** is saved to `e2e/recordings/recorded-flow.spec.js`. It looks something like this:

```js
// Raw recording — Claude will clean this up
import { test, expect } from '@playwright/test';

test('test', async ({ page }) => {
  await page.goto('http://localhost:3100/');
  await page.getByRole('textbox', { name: 'Username' }).fill('admin');
  await page.getByRole('textbox', { name: 'Password' }).fill('admin');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.goto('http://localhost:3100/purchase-order');
  await page.getByRole('button', { name: 'New Order' }).click();
  // ... more actions
});
```

**5. Give it to Claude** — say something like:
> "Here's my recording for goods receipt creation. Turn it into a proper test that validates the form fields load, the save works, and check the record appears in the list."

Claude will:
- For a mocked spec, take `test` and `expect` from `e2e/tests/helpers/test.js` instead of `@playwright/test`, so it records coverage for the pre-push selection (`docs/developer-tools.md`)
- Replace hardcoded URLs with `navigateTo()`
- Add `login()` with proper role/org context
- Add `expect()` assertions for every important step
- Handle edge cases (waits, timeouts, disabled fields)
- Save it in the right location (`e2e/tests/flows/`)

### Tips for recording

- **Do the happy path first** — record the simplest successful flow, then Claude adds edge cases
- **Don't worry about being perfect** — the recording is a starting point, not the final test
- **Pause and think** — the recorder captures everything; if you make a mistake, just redo it (Claude will clean up duplicates)
- **Record one flow at a time** — it's easier to manage than one giant recording

---

## Method 2: Discover with agent-browser + Automate

## Test Structure

```
e2e/
├── playwright.config.js              # Config (visible browser by default)
├── tests/
│   ├── helpers/
│   │   ├── auth.js                   # login(), switchContext(), navigateTo()
│   │   └── selectors.js             # Shared UI selectors (discovered, not guessed)
│   ├── smoke.spec.js                 # Verify windows load without JS errors
│   └── flows/
│       ├── navigation.spec.js        # Dashboard, sidebar, routing
│       ├── sales-order-crud.spec.js  # Sales Order list + form
│       ├── purchase-order-create.spec.js  # Purchase Order with role/org context
│       ├── invoice-preview-modal.spec.js      # GenericPreviewModal lifecycle (mock mode)
│       └── invoice-preview-persistence.spec.js # File persistence: GET/POST/DELETE (mock mode)
```

### Discover with agent-browser

[agent-browser](https://agent-browser.dev/) is a Rust CLI for browser automation designed for AI agents. It outputs a compact accessibility tree where each element gets a unique ref (`@e1`, `@e2`). This output maps directly to Playwright's `getByRole()` selectors.

### Installation

```bash
npm install -g agent-browser
agent-browser install              # Downloads Chrome
```

### Discovery session walkthrough

The goal is to navigate the UI, find actual selectors, and understand the flow before writing any test code.

#### 1. Login

```bash
agent-browser open http://localhost:3100
agent-browser snapshot -i
# → textbox "Username" [ref=e2]
# → textbox "Password" [ref=e3]
# → button "Sign in" [ref=e4]

agent-browser fill @e2 "admin"
agent-browser fill @e3 "admin"
agent-browser click @e4
agent-browser wait 2000
```

#### 2. Switch role and organization

```bash
# The Etendo logo is always visible — clicking it opens the context popover
agent-browser snapshot -i
# → button "Etendo" [ref=e2] (or the logo button)

# Expand sidebar to see org name
agent-browser click @e3    # sidebar toggle
agent-browser wait 300
agent-browser snapshot -i
# → button "*" [ref=e2]  ← this shows current org name

# Click it to open context switcher
agent-browser click @e2
agent-browser wait 500
agent-browser snapshot -i
# → combobox [ref=e2]: System Administrator
#   - option "F&B International Group Admin" [ref=e35]
# → combobox [ref=e3]: *
#   - option "F&B España - Región Norte" [ref=e53]
# → button "Apply" [ref=e4]

agent-browser select @e2 "F&B International Group Admin"
agent-browser wait 300
agent-browser select @e3 "F&B España - Región Norte"
agent-browser wait 300
agent-browser click @e4    # Apply
agent-browser wait 1000
```

#### 3. Navigate to a window

```bash
agent-browser open http://localhost:3100/purchase-order
agent-browser wait 2000
agent-browser snapshot -i
# → heading "Orders" [level=1, ref=e24]
# → button "New Order" [ref=e37]
# → columnheader "Transaction Document" [ref=e566]
# → columnheader "Business Partner" [ref=e569]
# → cell "Bebidas Alegres, S.L." [ref=e44]
# → cell "España Región Norte" [ref=e45]
```

#### 4. Explore the form

```bash
agent-browser click @e37   # "New Order"
agent-browser wait 2000
agent-browser snapshot -i
# → heading "New Order" [level=1]
# → textbox "Transaction Document*" [required, ref=e40]
# → textbox "Business Partner*" [required, ref=e41]
# → combobox "Partner Address*" [disabled, ref=e35]
# → button "Save" [ref=e33]
# → button "Save draft" [ref=e32]
# → button "Cancel" [ref=e30]
# → button "Order Line 0" [ref=e36]
# → button "+ Add Order Line" [ref=e38]
```

#### 5. Take a screenshot

```bash
agent-browser screenshot artifacts/e2e-report/discovery-purchase-order.png
```

#### 6. Close

```bash
agent-browser close
```

### Key commands reference

| Command | Purpose |
|---------|---------|
| `agent-browser open <url>` | Navigate to URL |
| `agent-browser snapshot -i` | Accessibility tree with refs (**main discovery tool**) |
| `agent-browser screenshot <path>` | Visual screenshot |
| `agent-browser click @eN` | Click element by ref |
| `agent-browser fill @eN "text"` | Clear and fill input |
| `agent-browser type @eN "text"` | Type into element (append) |
| `agent-browser select @eN "value"` | Select dropdown option |
| `agent-browser press Enter` | Press a key |
| `agent-browser get url` | Get current URL |
| `agent-browser get text @eN` | Get text content |
| `agent-browser wait 2000` | Wait N milliseconds |
| `agent-browser eval "js"` | Run JavaScript in page |
| `agent-browser network requests` | See API calls |
| `agent-browser close` | Close browser |

### Discovery checklist

For each window, discover and document:

- [ ] **Navigation** — URL path, menu item location
- [ ] **List view** — heading text, column headers, row structure
- [ ] **Search/filter** — search input, filter buttons
- [ ] **New button** — button text ("New Order", "New Record", etc.)
- [ ] **Form fields** — all inputs with names, types (textbox/combobox/spinbutton), required flag
- [ ] **Field dependencies** — e.g., Partner Address disabled until Business Partner selected
- [ ] **Save/Cancel** — button texts and disambiguation (Save vs Save draft → use `exact: true`)
- [ ] **Tabs** — child entity tabs (e.g., "Order Line 0", "Others")
- [ ] **Child table** — column headers, "Add" button

### Write the Playwright test

### Translating agent-browser output to Playwright

The accessibility tree from `snapshot -i` maps directly to Playwright's role-based locators:

| agent-browser output | Playwright equivalent |
|---|---|
| `button "New Order" [ref=e37]` | `page.getByRole('button', { name: 'New Order' })` |
| `textbox "Business Partner*" [required]` | `page.getByRole('textbox', { name: /Business Partner/ })` |
| `combobox "Warehouse*" [expanded=false]` | `page.getByRole('combobox', { name: /Warehouse/ })` |
| `heading "Orders" [level=1]` | `page.getByRole('heading', { name: 'Orders', level: 1 })` |
| `columnheader "Product"` | `page.getByRole('columnheader', { name: 'Product' })` |
| `cell "Draft"` | `page.getByRole('cell', { name: 'Draft' })` |

### Handling ambiguous selectors

When `snapshot -i` shows two elements with similar names (e.g., "Save" and "Save draft"), use `exact: true`:

```js
// agent-browser shows:
//   button "Save draft" [ref=e32]
//   button "Save" [ref=e33]

// Wrong — matches both:
page.getByRole('button', { name: 'Save' })

// Correct — matches only "Save":
page.getByRole('button', { name: 'Save', exact: true })
```

### Test template

```js
import { test, expect } from '@playwright/test';
import { login, navigateTo } from '../helpers/auth.js';

test.describe('Window Name', () => {

  test.beforeEach(async ({ page }) => {
    // login() switches to Group Admin + España Norte by default
    await login(page);
    await navigateTo(page, 'window-slug');
  });

  test('list view loads with correct columns', async ({ page }) => {
    await expect(page.getByRole('heading', { name: 'Window Title', level: 1 })).toBeVisible();
    await expect(page.getByRole('columnheader', { name: 'Column Name' })).toBeVisible();
  });

  test('can open new record form', async ({ page }) => {
    await page.getByRole('button', { name: 'New Record' }).click();
    await expect(page.getByRole('heading', { name: 'New Record' })).toBeVisible();
    // Check fields discovered via agent-browser
    await expect(page.getByRole('textbox', { name: /Field Name/ })).toBeVisible();
  });

  test('cancel returns to list', async ({ page }) => {
    await page.getByRole('button', { name: 'New Record' }).click();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('heading', { name: 'Window Title', level: 1 })).toBeVisible();
  });
});
```

### Update selectors.js

After discovering a new window, add its selectors to `e2e/tests/helpers/selectors.js`:

```js
export const myWindowList = {
  heading: { role: 'heading', name: 'Window Title', level: 1 },
  newButton: { role: 'button', name: 'New Record' },
  columns: {
    name: { role: 'columnheader', name: 'Name' },
    status: { role: 'columnheader', name: 'Status' },
  },
};
```

Then use the `byRole()` helper in tests:

```js
import { myWindowList, byRole } from '../helpers/selectors.js';

await expect(byRole(page, myWindowList.heading)).toBeVisible();
```

## Role and Organization Context

All tests run with **F&B International Group Admin** role and **F&B España - Región Norte** organization. This is configured in `e2e/tests/helpers/auth.js`:

```js
export const DEFAULT_ROLE = 'F&B International Group Admin';
export const DEFAULT_ORG = 'F&B España - Región Norte';
```

The `login()` function calls `switchContext()` automatically. To override for a specific test:

```js
await login(page, {
  role: 'F&B España, S.A - Sales',
  org: 'F&B España - Región Sur',
});
```

## Writing a New Test: Step by Step

1. **Start the dev server** — `make dev` (keep it running)
2. **Discover** — Use `agent-browser` to navigate, find selectors, understand the flow
3. **Create test file** — `e2e/tests/flows/{window-name}.spec.js`
4. **Update selectors** — Add discovered selectors to `selectors.js`
5. **Write tests** — Translate the agent-browser session into Playwright assertions
6. **Run** — `make test-e2e` (visible browser) or `make test-e2e-debug` (step by step)
7. **Fix failures** — Check screenshots in `e2e/test-results/`, re-discover if needed

## Alternative: Chrome DevTools MCP

If `agent-browser` is not available, Chrome DevTools MCP tools provide equivalent functionality:

| agent-browser | Chrome DevTools MCP |
|---|---|
| `agent-browser open <url>` | `navigate_page` |
| `agent-browser snapshot -i` | `take_snapshot` |
| `agent-browser screenshot <path>` | `take_screenshot` |
| `agent-browser click @eN` | `click` (with CSS selector) |
| `agent-browser fill @eN "text"` | `fill` (with CSS selector) |
| `agent-browser eval "js"` | `evaluate_script` |
| `agent-browser network requests` | `list_network_requests` |

**Prefer agent-browser** when available — it uses fewer tokens and provides direct element refs that map 1:1 to Playwright's `getByRole()`.

## Running Against Deployed Etendo

To test against a full Etendo instance instead of the dev server:

```bash
BASE_URL=http://localhost:8080/etendo/web/com.etendoerp.go make test-e2e
```

Set `ETENDO_USER` and `ETENDO_PASSWORD` env vars if credentials differ from `admin/admin`.

## Test Reports

Playwright generates HTML reports with screenshots on failure:

```bash
make test-e2e-report    # Opens the report in browser
```

Reports are saved to `artifacts/e2e-report/`. Screenshots from failed tests are in `e2e/test-results/`.

## Flaky Mocked Tests

A mocked test that fails and then passes with no change is a flake: log it, and quarantine it when it
repeats, in `e2e/quarantine.json`. Gating runs leave quarantined tests out and `run-e2e-full.sh` runs
them afterwards without blocking. The log and the rules are in `docs/testing/flaky-tests.md`.

## `data-testid` Convention

Shared UI components (`EntityForm`, `DetailView`, `ListView`, `DataTable`) emit `data-testid` attributes automatically. Use `page.getByTestId()` in tests — it's language-independent and survives text changes.

| Pattern | Example | Component |
|---------|---------|-----------|
| `field-{fieldKey}` | `field-businessPartner`, `field-partnerAddress` | EntityForm (all input types) |
| `action-{name}` | `action-save`, `action-cancel`, `action-new`, `action-save-draft` | DetailView, ListView buttons |
| `detail-view` | — | DetailView container |
| `list-view` | — | ListView container |
| `tab-{key}` | `tab-lines`, `tab-custom:attachments` | DetailView tab strip buttons (main strip and customTabsAfterBottom strip) |
| `row-{id}` | `row-ABC123` | DataTable rows |
| `option-{id}` | `option-ABC123` | SearchInput suggestions |
| `option-{field}-{id}` | `option-warehouse-ABC123` | DependentSelect items |
| `inline-add-field-{field}` | `inline-add-field-tax` | InlineSearchCombo text input (inline add/edit rows) |
| `inline-add-option-{field}-{id}` | `inline-add-option-tax-tax-1` | InlineSearchCombo portal dropdown items |
| `attachments-tab-panel` | — | AttachmentsTab root container |
| `attachments-dropzone` | — | UploadDropzone drag-and-drop area |
| `attachments-file-input` | — | Hidden `<input type="file">` — use `setInputFiles()` |
| `attachments-table` | — | AttachmentsTable root (wraps the generic `DataTable`, ETP-5526) |
| `attachments-empty-state` | — | Empty state shown when no files exist |
| `attachments-download-all` | — | "Download All (ZIP)" link above the grid (only callers passing `onDownloadAll`, e.g. SifAttachmentsSection) |
| `attachments-table-toolbar` | — | Row above the grid holding `attachments-download-all` (only rendered when `onDownloadAll` is passed) |
| `attachments-table-body` | — | Wrapper around the attachments `DataTable` |
| `row-{id}` | `row-att-001` | Individual attachment row — DataTable's own row testid since ETP-5526 (was `attachment-row-{id}`). Row checkboxes and the select-all are DataTable's (`Checkbox__eb5261`); the old `attachment-select-{id}` / `attachments-select-all` are gone |
| `attachment-uploading-{id}` | — | Name cell of an in-flight upload row (spinner, disabled checkbox when selection is on, no actions) |
| `attachment-actions-{id}` | `attachment-actions-att-001` | Hover action strip of a row (inside DataTable's quick-actions cell) |
| `attachment-name-{id}` | `attachment-name-att-001` | File name cell |
| `attachment-download-{id}` | `attachment-download-att-001` | Per-row download button (revealed on hover, `ROW_ACTION_BUTTON_NEUTRAL`) |
| `attachment-delete-{id}` | `attachment-delete-att-001` | Per-row delete button (revealed on hover, `ROW_ACTION_BUTTON_DESTRUCTIVE` + `IconicTrashIcon`) |
| `confirm-delete-dialog` | — | ConfirmDeleteDialog content (also used for replace confirmation) |
| `confirm-delete-confirm` | — | Confirm button inside the dialog |
| `confirm-delete-cancel` | — | Cancel button inside the dialog |
| `row-quick-actions` | — | RowQuickActions overlay container (per row) |
| `row-quick-action-{key}` | `row-quick-action-edit`, `-clone`, `-email`, `-more`, `-delete` | Canonical row quick-action buttons |
| `row-quick-action-delete-confirm` | — | Destructive button inside the row delete confirm dialog |
| `generic-preview-modal` | — | `GenericPreviewModal` card (the right-anchored panel) |
| `preview-drop-zone` | — | Drop zone inside GenericPreviewModal managed left panel |
| `preview-file-replace-input` | — | Hidden `<input type="file">` behind "Reemplazar archivo" in the list preview (`fileActions` mode) — use `setInputFiles()` |
| `file-viewer-more` | — | "Más" (⋯) button on the uploaded-file mini toolbar (`UploadedFileViewer`) |
| `file-viewer-menu` | — | Its dropdown menu |
| `file-viewer-replace` | — | "Reemplazar archivo" menu item |
| `file-viewer-delete` | — | "Eliminar archivo" menu item (opens `confirm-delete-dialog`) |
| `file-viewer-expand` | — | Click target over the file preview that opens the lightbox |
| `file-lightbox` | — | `FileLightbox` dialog container (`role="dialog"`) |
| `file-lightbox-title` | — | File name in the lightbox header |
| `file-lightbox-page-count` | — | Page count line (PDF only) |
| `file-lightbox-zoom-in` / `-fit` / `-zoom-out` | — | Lightbox zoom controls |
| `file-lightbox-replace` | — | Lightbox "Reemplazar archivo" button |
| `file-lightbox-delete` | — | Lightbox "Eliminar archivo" button (opens `confirm-delete-dialog`) |
| `file-lightbox-close` | — | Lightbox close (X) button |
| `filter-{key}` | `filter-alltab`, `filter-invoicestab`, `filter-rectificativeinvoicestab` (invoices); `filter-all`, `filter-persons`, `filter-companies` (contacts) | ListView subset filter buttons (second toolbar row). `{key}` is the entry's `key`, or else its `label` as declared (the i18n key, not the translated text) lowercased — so there is no `filter-todos` |
| `filter-status`, `filter-type`, `filter-date`, `filter-advanced` | — | ListFilterBar triggers in the first toolbar row (status, type — a column flagged `isTypeFilter` —, date range, "Filters"), each present only when the window has that filter. They share the `filter-` prefix with the subset buttons: scope a `[data-testid^="filter-"]` query to `list-toolbar-tabs` or `list-toolbar-filters` |
| `quick-filter-{name}` | `quick-filter-active` | ListView quick filter toggle buttons |
| `list-toolbar` | — | ListView idle toolbar container; carries the toolbar/body separator (absent under `hideListBar`) |
| `list-toolbar-main-row` | — | ListView toolbar flex-wrap row holding the subset tabs, the filters cluster and the actions cluster; `data-tabs-placement` = `inline` / `wrapped` when the window has subset tabs |
| `list-toolbar-tabs` | — | ListView toolbar subset tabs (`filter-<key>` buttons). First child of `list-toolbar-main-row` while they fit; the same element moves to its own line below (`data-tabs-placement="wrapped"` on the main row) when they do not. Absent without `subsetFilters` |
| `list-toolbar-filters` / `list-toolbar-actions` | — | ListView toolbar clusters: quick filters, ListFilterBar triggers and the `view-toggle` (last) / main actions |
| `list-share-link` | — | ListView toolbar Share button: copies the current page URL, query string included (absent under `hideLink`) |
| `selection-count` | — | ListView selection bar (count of selected rows) |
| `list-progress-bar` | — | ListView loading progress indicator |
| `global-search-trigger` | — | CommandPalette trigger button |
| `global-search-input` | — | CommandPalette search input |
| `menu-item-{slug}` | `menu-item-sales-order` | SideMenu navigation items |
| `topbar-user-menu` | — | UserAvatarButton trigger |
| `topbar-notifications` | — | TopBar notification bell |
| `topbar-back` | — | TopBar back navigation button |
| `topbar-more-actions` | — | TopBar kebab / 3-dot menu |
| `topbar-title-block` | — | TopBar title + breadcrumb block (left grid column, elides) |
| `topbar-breadcrumb` | — | TopBar breadcrumb line |
| `topbar-record-count` | — | Record-count badge next to the list title (absent under `hideRecordCount`) |
| `topbar-breadcrumb-current` | — | Current page level when the breadcrumb is collapsed/structured |
| `topbar-breadcrumb-overflow` | — | Breadcrumb `⋯` trigger (>3 levels) |
| `topbar-breadcrumb-overflow-menu` | — | Breadcrumb `⋯` dropdown |
| `topbar-breadcrumb-overflow-item` | — | Hidden intermediate level inside the dropdown |
| `topbar-search-slot` | — | Middle grid column holding the 392px search, centered in the visible bar (header border box) |
| `topbar-quick-actions` | — | Right-side quick actions group |
| `topbar-quick-action-{id}` | `topbar-quick-action-notifications` | Page-supplied quick action (inline or in the right `⋯`) |
| `topbar-quick-actions-overflow` | — | Right-side `⋯` trigger (compact breakpoint only) |
| `topbar-quick-actions-overflow-menu` | — | Right-side `⋯` popover |
| `user-menu-logout` | — | User menu logout button |
| `user-menu-language-{code}` | `user-menu-language-en_US` | User menu language option (`role=menuitemradio`, `aria-checked`; round flag inside, `<testid>-flag`) |
| `user-menu-header` / `user-menu-email` / `user-menu-role` / `user-menu-org` | — | User menu header (ETP-6365, Figma): name, email (only if the session exposes one), role and organization pills. Menu groups: language, environments and companies (`menu-my-companies`, `menu-tenant-upgrade`), account (`menu-account`, `menu-cookie-settings`), logout (`user-menu-logout`); a divider is drawn only between non-empty groups |
| `location-field-{name}` | `location-field-city`, `location-field-postalCode` | Location modal input fields |
| `location-country-picker` | — | Location modal country select |
| `location-save` | — | Location modal save button |
| `field-{type}-{name}` | `field-select-warehouse`, `field-number-qty` | Generic typed field inputs |

## Stable IDs — Public Contract

The following element `id` attributes are used by E2E tests and **must not change** without
updating the corresponding test files. They are a public API.

| ID | Screen | Usage |
|----|--------|-------|
| `#reg-name` | Register | Full name input |
| `#reg-email` | Register | Email input |
| `#reg-password` | Register | Password input |
| `#login-email` | Login | Email input |
| `#login-password` | Login | Password input |
| `#forgot-email` | Forgot Password | Email input |
| `#fullName` | Profile step | Full name input |
| `#countryCode` | Profile step | Country code selector |
| `#clientName` | Company step | Company name input |
| `#fiscalIdValue` | Company step | Fiscal ID input |
| `#onboarding-language` | Onboarding | Language selector |

## Component Testability Checklist (MANDATORY for new components)

Every new UI component MUST include:

- [ ] `data-testid` on interactive elements (buttons, inputs, selects, toggles)
- [ ] `data-testid` on container elements E2E tests need to locate (rows, cards, panels, modals)
- [ ] `data-testid` on action triggers (save, delete, cancel, confirm, submit)
- [ ] `aria-label` on icon-only buttons (buttons with only an SVG/icon and no visible text)
- [ ] `role` attributes on semantic containers that use `<div>` instead of native HTML
- [ ] No `data-testid` uses dynamic CSS classes or translated text

### Naming convention

`{context}-{element}` or `{context}-{element}-{identifier}`

Examples: `filter-status`, `subtab-row-{id}`, `location-field-city`, `action-bulk-delete`

### Codemod

Run `npm run check:data-testid` to verify all React components have baseline `data-testid`.
Run `npm run apply:data-testid` to auto-add missing testids (generates `ComponentName__hash`).
Files can opt out with `// @data-testid-ignore`.

## Document status attributes

Document-aware components expose status via `data-*` attributes for test assertions:

| Attribute | Element | Values |
|-----------|---------|--------|
| `data-doc-status` | Detail view container (`data-testid="detail-view"`) | `DR` (draft), `CO` (completed), `VO` (voided), `CL` (closed) |
| `data-row-status` | List view rows (`data-testid="row-{id}"`) | Same as above |
| `data-status` | Status badge (`data-testid="document-status-pill"`) | Same as above |

### Gotcha: opening a record from a list that has a row preview

Two facts make `row.dblclick()` the wrong way to reach a detail view, and both
produce the same misleading symptom — a `getByTestId('detail-view')` timeout
that looks like a slow page instead of a wrong click:

1. **Row activation does not navigate on preview-enabled lists.** When a window
   passes `renderPreview` to `ListView` (purchase-invoice, sales-invoice, …),
   `buildRowNavigateHandler()` (`components/contract-ui/ListView.jsx`) swaps the
   navigate handler for "open the row-preview overlay". Double-clicking a row
   there opens `GenericPreviewModal`, never the detail.
2. **`GenericPreviewModal` has no Escape handler.** Its only exits are the header
   close button and a click on its full-viewport backdrop (the modal card's
   parent element; the card is inset 8px, so a click at `y < 8` always lands on
   the backdrop). `page.keyboard.press('Escape')` does *not* dismiss it — and
   while it is up, its `fixed inset-0` backdrop swallows every pointer event
   aimed at the list underneath.

The reliable route into a record from a list is the row's own quick action:
hover the row, then click `row-quick-action-edit` **scoped to that row**. That
button is icon-only — its label lives in `aria-label`/`title` — so a
`page.locator('button', { hasText: /editar|edit/i })` locator can never match
it and silently resolves to some other button on the page.

`e2e/tests/helpers/purchase-helpers.js` wraps all of this:
`dismissPreviewModal(page)`, `openListRow(page, rowLocator)`,
`openRowByStatus(page, { status })`, and `rowByDocumentStatus(page, status)`
(which prefers `data-row-status` over translated cell text). Prefer
`page.getByTestId('row-<id>')` whenever the test already knows the record id —
"the first Completed row" also matches leftovers from earlier runs.

### Gotcha: header fields hidden behind "Mostrar más datos"

Since ETP-5513 the header `EntityForm` renders only its first 2 rows (required
fields first). The rest sit behind "Mostrar más datos"
(`data-testid="form-show-more-toggle"`), and the collapsed fields are **not in
the DOM** until that block is expanded. A bare `page.getByTestId('field-<key>')`
on a header field can therefore fail with "element(s) not found" even though the
field exists on the form.

Reach header fields through the shared helpers in
`e2e/tests/helpers/purchase-helpers.js`, called after the form is ready
(`waitForDetailReady`):

| Helper | Use when | Behavior |
|--------|----------|----------|
| `revealHeaderField(page, key, { timeout })` | The field must exist | Expands only if the field is not rendered yet, asserts it is visible and returns its locator (chip or input). Fails with a message that tells "not on this form" apart from a typo or a slow render |
| `hasHeaderField(page, key)` | Some documents lack the field (e.g. `warehouse`) | Resolves to `true`/`false` after the same lazy expansion; waits briefly for the field or the toggle first, so "not rendered yet" is not read as "absent" |
| `expandHeaderFields(page)` | You need every collapsed block open | Opens every collapsed toggle; idempotent, never closes an open block, no-op when there is no toggle |

Never conclude that a field is absent because a bare `count()` returned 0 — on a
collapsed form that is the expected result. Known follow-up: some sales specs
(`e2e/tests/flows/sales/*`) still read `field-paymentTerms` directly and should
move to these helpers.

## Toast selectors

Sonner v2 renders `data-type` on each toast element. Use these selectors in E2E tests:

| Selector | Matches |
|----------|---------|
| `[data-type="error"]` | Error toasts (`role="alert"`) |
| `[data-type="success"]` | Success toasts |
| `[data-type="warning"]` | Warning toasts |
| `[data-type="info"]` | Info toasts |

The global `<Toaster />` also adds CSS class hooks: `toast-error`, `toast-success`, `toast-warning`, `toast-info`.

## Writing a mocked list/detail spec

For features that live on the list grid (e.g. RowQuickActions) you can run specs against `make dev` without an Etendo backend. The `login()` helper in `tests/helpers/auth.js` seeds a fake token and a generic `**/sws/**` mock that returns empty lists. Install **more specific** routes after login to feed synthetic rows — Playwright matches routes in **reverse registration order**, so specific wins over generic.

### Minimal template

```js
import { test, expect } from '@playwright/test';
import { login } from '../helpers/auth.js';

const ROWS = [
  { id: 'row-001', documentNo: 'DOC-001', documentStatus: 'DR' },
  { id: 'row-002', documentNo: 'DOC-002', documentStatus: 'CO' },
];

async function installListMock(page, spec) {
  await page.route(`**/sws/neo/${spec}/header**`, async (route) => {
    const req = route.request();
    const url = req.url();
    if (req.method() === 'GET' && !/\/header\/[^/?]+/.test(url)) {
      // List fetch
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ response: { data: ROWS, totalRows: ROWS.length } }),
      });
    }
    if (req.method() === 'GET') {
      // Detail fetch — match by id and return a single-element envelope
      const m = url.match(/\/header\/([^/?]+)/);
      const found = ROWS.find(r => r.id === m?.[1]) ?? ROWS[0];
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ response: { data: [found] } }),
      });
    }
    return route.fallback();
  });
}

test.describe('My feature — sales-order', () => {
  test.beforeEach(async ({ page }) => {
    await login(page);
    await installListMock(page, 'sales-order');
    await page.goto('/sales-order');
    await page.waitForLoadState('networkidle').catch(() => {});
  });

  test('hover reveals the overlay', async ({ page }) => {
    const row = page.locator('tbody tr').filter({ hasText: 'DOC-001' }).first();
    await row.hover();
    await expect(row.getByTestId('row-quick-actions')).toBeVisible();
    await expect(row.getByTestId('row-quick-action-edit')).toBeVisible();
  });
});
```

### Conventions for mocked specs

- **File name suffix `.mocked.spec.js`** — distinguishes from specs that need a real backend.
- **Identify rows by display text**, not by index — `tbody tr.filter({ hasText: 'DOC-001' })` survives reorderings.
- **Use `getByTestId()`** instead of `[data-testid="..."]` — built-in retry and cleaner traces.
- **Match list vs detail by regex on the URL** — `/\/header\/[^/?]+/.test(url)` is the detail GET.
- **Custom field keys** — some windows expose the document number under a different field (e.g. purchase-invoice uses `orderReference`, not `documentNo`). Mirror the value into both keys when mocking so a single locator works across windows.
- **Per-window expected buttons** — if your overlay/feature is gated by the custom window file (`onClone`, `onEmail`, `menuActions`, `documentPreview`), parametrize the asserts so each window verifies its own wiring (catches regressions where a custom window stops passing a handler).
- **Numeric field clearing normalises to `defaultValue`** — when a user clears a numeric inline-add or inline-edit field and moves focus away, `DataTable.jsx` and `InlineLinesPanel.jsx` automatically substitute the field's `defaultValue` (or `min` if `defaultValue` is absent) before the save payload is built. In tests, assert the intercepted POST/PATCH body contains the expected numeric value (e.g. `0` for discount, `1` for quantity), never `undefined` or `''`. Do not assert that the input displays empty after blur — it will display the normalised value. See `docs/feedback.md` (ETP-4277) for the full root-cause explanation.

### Mocking the shared `LoginStep` SSO button (Google)

The shared `LoginStep` (`etendo-go-core`) renders its Google button only when
`getConfiguredSsoProviders()` finds a non-empty `import.meta.env.VITE_GOOGLE_CLIENT_ID`
(`src/onboarding/sso.js`), and a Vite build bakes that value at build time — so a mocked
run has no SSO surface unless the E2E build is configured for it. `scripts/run-e2e-full.sh`
sets a public placeholder for the mocked suite (`VITE_GOOGLE_CLIENT_ID`, a Google Web
client id is a public identifier, not a secret).

The provider SDK itself is the boundary a spec stubs, the way the unit test mocks
`onboarding/sso`: define `window.google.accounts.id` with `page.addInitScript` — its
`initialize` captures the credential callback and its `renderButton` renders a button whose
click fires that callback. `loadGoogleIdentityScript()` short-circuits on an existing
`window.google.accounts.id`, so Google's CDN is never contacted. Example:
`e2e/tests/flows/system/user-invitation.mocked.spec.js`.

### Gotcha: route patterns ending in `word**` cross `/`, match `wordX`, and overlap with `word/**`

On the pinned Playwright (1.58.2, `e2e/package.json`), `page.route('**/sws/neo/<spec>/header**', h)` matches `/header`, `/header?x=1`, `/header/{id}` and `/header/{id}/action/x` — a bare `word**` crosses `/` — **and also `/headerX`**. `.../header/**` matches only sub-paths (`/header/{id}`, `/header/{id}/action/x`), not the bare `/header`. The brace form `header{/**,}**` behaves like the bare `header**`.

Consequence of registering both globs (the old recommendation): every sub-path request matches BOTH routes. When the first handler calls `route.fallback()`, Playwright offers the request to the next matching route, which is the same handler, so the handler body runs twice. A counter or journal written inside it (e.g. a `headerReads` count) double-counts, and `headerX`-style URLs are wrongly caught.

**Prefer one route**: `mockNeoEntity` (see "Mock builders") registers a single RegExp for `/sws/neo/<spec>/<entity>` followed by `/`, `?` or end of URL. Hand-written routes can do the same, escaping the spec/entity text first:

```js
await page.route(/\/sws\/neo\/sales-order\/header(?:[/?]|$)/, handler);
```

If you keep two globs, make the handler idempotent (no counting, no side effects before a fallback). Other specs still register both globs; migrating them is out of scope for this note.

A request that matches no spec route falls through to whatever more generic route was registered earlier (commonly the catch-all `**/sws/**` from `login()`), which silently returns an empty/default payload — the symptom looks nothing like a mocking bug: disabled buttons, empty tabs, hidden "Add Line", timeouts waiting for data that was "definitely mocked". Patterns that already end in `/**` (e.g. the generic `**/sws/**` catch-all) are unaffected, and patterns scoped to a query string (a literal `?**`, e.g. `**/sws/neo/session?**`) are a different, deliberate case.

### Root cause of the above: a silently downgraded `@playwright/test` pin

The glob-crossing bug described above is not a permanent Playwright limitation — it's specific to `@playwright/test` `1.50.0`. Verified empirically: the exact same isolated repro (two `page.route()` calls, no app code) fails on `1.50.0` and passes cleanly on `1.58.2`.

`e2e/package.json` was pinned to `"1.50.0"` (no caret) by an unrelated commit that was only trying to bump the `schema_forge_core` preview pin (`7c38d5cf2`, ETP-4763) — the Playwright downgrade from `"^1.50.0"` was accidental collateral. Because `e2e/` has **no committed lockfile**, this silently forced every fresh `npm install` onto that exact old version from then on, with no warning. It also explains why the 55-test failure wasn't reproducible for everyone on the team: anyone who ran `npm install` before that commit landed, or who had a stale `node_modules` with a newer resolved version already on disk, never hit it.

**Current pin:** exact `"1.58.2"` (still no caret, deliberately — see reasoning below). If you ever need to bump this again, pin exactly and verify the new version doesn't reintroduce glob-matching regressions before merging; don't switch to a caret range, since a caret + no lockfile is what let this drift happen unnoticed in the first place. When bumping, re-check the glob behaviour described in the gotcha above; the single RegExp route used by `mockNeoEntity` does not depend on Playwright's glob matcher at all.

### Canonical reference

`e2e/tests/flows/platform/row-quick-actions.mocked.spec.js` covers the four pilot windows (sales-order, purchase-order, sales-invoice, purchase-invoice) and is the recommended starting point for any list-row UI test. It demonstrates: mocked list+detail endpoints, per-window expected-button matrix, hover→overlay assertion, edit-navigates-to-detail flow, and delete-opens-dialog flow.

### Layout reference: list toolbar at 1280×720 (ETP-5509)

`e2e/tests/flows/platform/list-toolbar-1280.mocked.spec.js` is the only automated guard for the
list toolbar's **geometry** — jsdom has no layout, so the unit suite
(`ListView.toolbarLayout.vitest.jsx`) feeds the fit check stubbed widths. At 1280×720 with the
navigation rail expanded it checks, for purchase-invoice, sales-invoice, contacts, product,
warehouse, payment-in, payment-out and chart-of-accounts (ETP-5593 — its tree controls share the
main row): the subset tabs (`list-toolbar-tabs`) are rendered once, either opening the first line
or on a line of their own below it (`data-tabs-placement`); the main row does not overflow, none
of its buttons is clipped and the filters and actions clusters keep their 16px minimum gap; the
toolbar paints its bottom border and ends above the grid. It also re-measures sales-invoice with a
date range and a status applied, checks payment-in and every subset-tab window at 1920×1080
(single row there), resizes purchase-invoice down to 960px and back to prove the tabs move and
return live without losing focus, and pins Product's view toggle after "Filtros" (the
pre-ETP-5509 order) at both resolutions. Layout reference: `docs/list-filters.md` → "Toolbar
layout (ETP-5509)".

```bash
cd e2e
CI=1 E2E_RETRIES=0 npx playwright test tests/flows/platform/list-toolbar-1280.mocked.spec.js --project=mocked
```

- Run it against plain `make dev`, **not** `make dev-mock` — it feeds the lists through
  `page.route()` (see the `VITE_MOCK` gotcha below). `CI=1` runs headless and `E2E_RETRIES=0`
  turns retries off, so a layout failure is reported on the first attempt.
- The `login()` mock session renders in `es_ES`, the wider of the two locales. That is kept on
  purpose: the fit assertions are measured against the longer labels.

### Layout reference: phone at 390×844 (ETP-6655)

`e2e/tests/flows/platform/mobile-390.mocked.spec.js` is the guard of the **phone geometry**, next to
the 1280×720 specs above. At 390×844 it checks the closed/open drawer and the top bar search (M1),
Home stacked full width (M2), the sales-invoice and contacts lists as cards instead of the table
(M3, M5), the preview filling the screen with a "Documento" tab (M4) and the invoice record page
with totals not overlapping Docs/Notes (M4b). Every step also asserts no horizontal page scroll and
no control past the right edge. D1 repeats the routes at 1280×720 to prove the rail, the table and
the 972 px side preview did not move. Run it like the 1280 specs (plain `make dev`, not
`make dev-mock`); screenshots are attached with `E2E_CAPTURE_SCREENSHOTS=1`.

## Mock-mode Tests (No Backend Required)

Some tests run entirely in mock mode — no `BASE_URL` and no live Etendo instance. They seed `localStorage` with a fake token via `login()` and intercept API calls with `page.route()` to serve synthetic data.

Key patterns used in `invoice-preview-modal.spec.js` and `invoice-preview-persistence.spec.js`:

```js
// Seed localStorage token + catch-all 200 for all /sws/** routes
await login(page);

// Register a specific route override AFTER login() — takes priority (LIFO)
await page.route('**/sws/neo/preview-file**', (route) => {
  if (route.request().method() === 'GET') {
    route.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ fileName: 'receipt.pdf', mimeType: 'application/pdf', fileData: '<b64>' }) });
  } else {
    route.fallback(); // let POST/DELETE hit the catch-all
  }
});

// Assert a network request was made with specific params
const req = await page.waitForRequest(
  (r) => r.url().includes('/sws/neo/preview-file') && r.method() === 'GET'
);
const url = new URL(req.url(), 'http://localhost');
expect(url.searchParams.get('specName')).toBe('purchase-invoice');

// Simulate file upload via hidden input
const fileInput = page.locator('[data-testid="preview-drop-zone"] input[type="file"]');
await fileInput.setInputFiles({ name: 'receipt.pdf', mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4...') });
```

The locale defaults to `es_ES` in mock mode (no real `LocaleProvider` data). Use regex selectors to handle both locales:
```js
page.getByRole('button', { name: /cerrar|close/i })
```

### Mock builders

A mocked spec should state only what its test is about. The plumbing every spec used to copy
(the `{ response: { data, totalRows } }` envelope, the route per entity, the
callout/defaults/selectors fallback, a complete draft record) lives in two helpers under
`e2e/tests/helpers/mocks/`:

- `records.js` — pure data builders, no Playwright: `orderHeader({ kind })`, `orderLine`,
  `invoiceHeader({ kind })`, `invoiceLine`, `businessPartner`, `product`. `kind` is `'sales'`
  or `'purchase'`. Each returns a complete DRAFT record (required fields and their
  `$_identifier` filled, so `buildSaveGate` does not silently disable Confirm); overrides are a
  shallow spread.
- `neoRoutes.js` — `mockNeoEntity(page, { spec, entity, rows, handle, echoWrites })` plus
  `neoList`, `neoOne`, `fulfillJson`. It registers one RegExp route (the entity and its sub-paths, not `<entity>X`), falls back
  `callout|defaults|selectors` to `login()`'s stub, serves the list and `/<entity>/<id>`
  details from `rows` (the row with that id, else the first) and falls back for the
  rest. `rows` is an array, or a function `(ctx) => rows` re-evaluated on every request for
  stateful specs. `handle(route, ctx)` runs first, with
  `ctx = { request, url, method, id, action, isDetail }`; return `true` when it fulfilled,
  fell back or aborted the route, falsy to let the defaults run (per-test logic such as
  optimistic locking or a call journal stays in the spec). `echoWrites: true` answers a
  PATCH/PUT of a known row with that row, as a backend does, so a save-before-confirm
  refetch stays consistent. `fulfillStaleRecord(route)` answers a write with the real 409
  `stale_record` body.

The mocked `GET /sws/go/session` body is built in one place: `mockSessionPayload({ csrfToken, ...overrides })`
in `e2e/tests/helpers/auth.js`, used by both `login()` and `declareCookieSession()`. Without
`csrfToken` the session resolves to the bearer scheme; passing one makes it a cookie session.
A spec that must answer `/sws/go/session` itself builds its body from it instead of copying
the shape.

```js
await login(page);
await mockNeoEntity(page, { spec: 'sales-order', entity: 'header', rows: [orderHeader({ id: 'so-1' })] });
await mockNeoEntity(page, { spec: 'sales-order', entity: 'lines', rows: [orderLine()] });
```

Add a builder when a second spec needs the same record shape; derive its defaults from the
existing mocked specs rather than inventing fields, and add a case to
`e2e/tests/helpers/__tests__/records.test.js`. Install the mocks AFTER `login()`. Example:
`flows/sales-purchases/order-confirm.mocked.spec.js`. These builders are for mocked
specs only; `sales-helpers.js`, `purchase-helpers.js` and `product-helpers.js` create real data
against a live backend.

### Gotcha: `VITE_MOCK=true` silently bypasses `page.route()` mocks

`make dev-mock` starts the dev server with `VITE_MOCK=true`, which makes the app shell replace `window.fetch` with a wrapper that serves data straight out of the generated `mockData.js` files, before the request ever reaches the network layer. Playwright's `page.route()` intercepts real network requests — with `VITE_MOCK=true` there is no network request to intercept, so a carefully installed `.mocked.spec.js` route mock is silently ignored and the page renders whatever `mockData.js` happens to contain instead. This broke even the canonical `document-posting.mocked.spec.js` for reasons that had nothing to do with the test's own correctness, until the dev server was restarted as a plain `vite --port <port>` (no `VITE_MOCK`) instead.

**`fiscal-config.mocked.spec.js` specifically:** run it against plain `make dev`, **not** `make dev-mock` / `dev:mock`. Under `dev:mock` the app's `apiBaseUrl` is not wired to the `/sws/neo/*` NEO endpoints the fiscal-config hooks fetch, so config-loading assertions fail with a misleading `HTTP 404` that looks like a test bug but is really the wrong dev-server mode. Start plain `make dev` first.

**Rule of thumb:** for any `.mocked.spec.js` test that installs `page.route()` interceptors, run the dev server WITHOUT `VITE_MOCK` — `make dev`, or `cd tools/app-shell && npx vite --port <port>` directly. Despite its name and its "required for E2E tests" `Makefile` comment, `make dev-mock` is for manual/offline UI browsing against bundled sample data, not for the `page.route()`-based mocked-spec pattern described throughout this guide. If a mocked spec fails in ways that don't match the assertion you wrote (wrong data, mock never hit, unrelated fields), check which dev server mode is running before debugging the test itself.

## Tips

- **Start with smoke tests** — just verify the window loads. Then add flow tests.
- **One flow per file** in `tests/flows/` — keeps tests focused and easy to run individually.
- **Use role-based selectors** — `getByRole('button', { name: 'Save' })` is more resilient than CSS selectors.
- **Re-discover after pipeline changes** — when `generate-frontend.js` regenerates a window, run `agent-browser snapshot -i` to verify selectors still match, then update `selectors.js`.
- **Run a single test** — `cd e2e && npx playwright test tests/flows/purchase-order-create.spec.js --headed`
- **Run a single suite** — `cd e2e && npx playwright test tests/flows/attachments.mocked.spec.js --headed --grep "Suite C"`
- **Debug mode** — `make test-e2e-debug` pauses on each step so you can inspect the browser.
