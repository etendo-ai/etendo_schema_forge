# ETP-6615 Implementation plan: Invoice inbox, processing-time KPI (PDF vs manual)

- **Jira:** ETP-6615
- **Epic:** ETP-6046
- **Status:** approved by the product owner on 2026-12-13
- **Decisions:** D1-D7 (approved with the plan) plus two follow-up decisions, D1b and D5b, which override the matching parts of the plan text below.

## Follow-up decisions (override the plan text)

### D1b - Batch confirm share

Each document in a batch confirm gets an equal share of the browser-measured dialog time (`dialogMs / N`, measured from opening the confirm dialog until the user presses Confirm) plus the server-measured duration of its own confirm.

- The network round trip of the confirm request itself (about 0.1-0.5 s per document, under 1 % of the 36 s target, always an underestimate) is NOT counted.
- This is accepted as documented debt. Register it through the `feature-debt` skill when delivering; it is never self-accepted.
- The exact alternative (freeze all events when the batch ends) was rejected: it changes the sibling KPI event and loses documents if the tab closes.

### D5b - Idle rule (replaces the "credit" model in section 6)

The rule follows the ticket literally.

- Activity = click, key, scroll or wheel inside the panel.
- Every GAP between two consecutive activities is decided when it closes: gap <= 120 s counts entirely; gap > 120 s is discarded entirely (no 2-minute gift).
- A hidden tab pauses the clock (hidden time never counts; showing the tab counts as an activity).
- Periodic flushes (30 s) report only completed, decided gaps; the trailing undecided gap is carried over.
- On close / navigation / pagehide, the trailing gap since the last activity counts only if <= 120 s.
- The same rule applies to the batch-confirm dialog phase (decided 2026-12-14): the dialog gets its own clock instance, activity is a click, key, wheel or scroll inside the dialog, and `dialogMs` is the decided time. The upload operation time is not affected: it stays the wall time of the operation.
- The pure module `invoiceInboxReviewClock.js` must implement this and be unit-tested with these cases: 30 s work + 9.5 min idle + click = 30 s; 1 min pause counts fully; exactly 120 s counts; 121 s is discarded; hidden tab; switch document.

Hard rules (from the investigation): all repos verified on the feature/ETP-6615 worktree and etendo-kpis main.

## 1. Architecture and data flow

- Browser: upload operation (T_up, N files) -> POST /upload per file -> Intake creates the row in PROCESSING and starts the extraction clock (DB `now()`). When the upload drains: POST /invoice-inbox/review-time `{source:upload, ms:T_up/N each}`.
- Worker exits PROCESSING (persist / fail / failOrRelease final / failExhausted) -> `extraction_seconds += now() - extraction_started`, `extraction_started = NULL`. The worker's claim and a release for a retry do NOT touch the clock (queue wait and retry wait count, as the ticket defines it).
- "Reprocesar con IA" -> Reprocess.claim returns the row to PROCESSING, restarts the extraction clock (`extraction_started = now()`), keeps `extraction_seconds` (D3: accumulate all passes).
- Review panel open (activity / idle / visibility) -> periodic / close / nav / pagehide -> review-time `{source:panel}`.
- Batch confirm: dialog phase ms / N goes in the confirm body `{timing:{shareMs}}`; confirm commits; then a post-commit FREEZE: review += share + server confirm duration; processing = extraction + review (written once). Panel confirm flushes panel time first and sends `shareMs` 0.
- Event `backend_invoice_inbox_document_confirmed` gets `extraction_seconds`, `review_seconds`, `processing_seconds` -> saved Mixpanel Insights report (average, breakdown by `adjusted`) -> etendo-kpis KPI.
- The `ETGO_INCOMING_DOCUMENT` row is the source of truth; the event is a projection sent once per document on first move to CONFIRMED (same rule as ADJUSTED). All server-side time arithmetic uses the database clock `now()`.

## 2. Data model

File: `src-db/database/model/tables/ETGO_INCOMING_DOCUMENT.xml`.

Columns (all nullable, DAL property in parentheses):

| Column | Type | DAL property | Meaning |
|---|---|---|---|
| `EXTRACTION_SECONDS` | DECIMAL | `extractionSeconds` | Sum of all PROCESSING passes |
| `REVIEW_SECONDS` | DECIMAL | `reviewSeconds` | Panel time + upload share + confirm share at freeze |
| `PROCESSING_SECONDS` | DECIMAL | `processingSeconds` | Written once at freeze |
| `EXTRACTION_STARTED` | TIMESTAMP | `extractionStarted` | Internal; start of the current pass, NULL outside PROCESSING |

- NULL means "not measured" (D4). New rows get 0 / 0 / NULL / `now()`. Rows existing before the deploy keep NULL; SQL NULL arithmetic keeps them NULL forever, the freeze gives NULL and the event carries no times. Nothing defaults to 0.
- Postgres trap: `GREATEST`/`LEAST` ignore NULLs (`LEAST(NULL,14400)=14400`), so every review UPDATE must carry `AND review_seconds IS NOT NULL`.
- AD dictionary: 4 `AD_ELEMENT` + 4 `AD_COLUMN` rows (reference 22 Number for seconds, 16 DateTime for the timestamp; not mandatory; updatable Y; no `AD_FIELD`), copying `Processing_Attempts` (`AD_COLUMN.xml` ~9911). UUIDs only via `make uuid`. Keep sourcedata sorted by UUID (`check-etgo-xml.sh` / `fix-etgo-xml-order.sh`). `src-gen` is regenerated by the build, never hand-edited.
- Contract (D6): four `decisions.json` entries next to `processingAttempts` (~line 147): visibility `system`, derivation `fromConfig`, with a reason; then `make regen ONLY=invoice-inbox PUSH_TO_NEO=1` (needs the columns in the local DB) and `./gradlew export.database`. `contract.json` / `contract.mcp.json` are regenerated, never hand-edited.
- All writes are native SQL so `UPDATED` is never touched.
  - Start: Intake, in the ingest transaction just before commit; Reprocess, in its claim statement. The worker's claim does not touch it.
  - Stop: same transaction/statement as each PROCESSING exit. A release for a retry is not an exit.
  - Review: own transaction per review-time request.
  - Freeze: own short transaction right after the confirm unit commits.
- Confirm-retry idempotency: the freeze runs only right after a successful commit; guarded by `WHERE status='CONFIRMED' AND processing_seconds IS NULL`; `alreadyConfirmed` requests never reach it; a failed attempt rolls back and writes nothing time-related; review time entered between attempts is kept (review-time is accepted in ERROR).
- Reprocess idempotency: reprocess only restarts `extraction_started`; it never resets `extraction_seconds` or `review_seconds`; a row can only be claimed from a non-PROCESSING state so passes never overlap.

## 3. Backend changes

Path: `modules/com.etendoerp.go/src/com/etendoerp/go/schemaforge/`.

Stop fragment everywhere:

```
extraction_seconds = extraction_seconds + GREATEST(0, EXTRACT(EPOCH FROM (now() - extraction_started))), extraction_started = NULL
```

One constant in a new package-private helper `InvoiceInboxTiming` (it also holds caps, freeze and the review UPDATE).

**Entries (start the clock)**

1. `InvoiceInboxIntake.ingest` (~194): before `commitAndClose`, native UPDATE `extraction_started = now()`; in `newRow()` (253-266) set `extractionSeconds=0`, `reviewSeconds=0`.
2. `InvoiceInboxReprocess.claim` (270-281): add `extraction_started = now()` to SET, leave `extraction_seconds` untouched.

**Exits (stop the clock)**

3. `WorkStore.fail` (202).
4. `WorkStore.failOrRelease` (215): first UPDATE only (final ERROR); the release branch is not an exit. `WorkStore.releaseForRetry` (OCR retry, new in the latency work) is not an exit either: the row stays PROCESSING and the clock keeps running.
5. `WorkStore.failExhausted` (243): sweeper bulk ERROR.
6. `Processor.persist` (421-439).
7. `Processor.persistReprocessed` (386-418).

For 6 and 7, add `store.closeExtraction(id)` (native fragment `WHERE id=:id AND status <> 'PROCESSING'`), called after `OBDal.save(row); flush()` and before `commitAndClose()`.

**Not exits:** `lockIfProcessing == false`; an interrupted worker leaves PROCESSING (lease wait counts as extraction); Discard cannot touch PROCESSING; `ConfirmFailure` only moves rows already out of PROCESSING.

**Other changes**

- New `InvoiceInboxReviewTime` built-in endpoint, modelled on `InvoiceInboxReprocess` (serves / handle / apply, bounded body reader, `BoundedJsonParser`).
- `NeoBuiltInEndpointHandler` (117-128): one more delegation-only branch.
- `InvoiceInboxConfirm`:
  - `confirm()` records `nanoTime`.
  - `parse()` (219-234) accepts `timing`.
  - `confirmRow()` (105-134), after `done` and before telemetry (line 132), calls `InvoiceInboxTiming.freezeAtConfirm(rowId, shareSeconds + serverSeconds)`: a native `UPDATE ... RETURNING extraction_seconds, review_seconds, processing_seconds` + `commitAndClose`; it never throws (warn log, empty result).
  - Then `InvoiceInboxTelemetry.documentConfirmed(done.adjusted, clientId, times)`.
- Freeze statement: `review_seconds = review_seconds + :share, processing_seconds = extraction_seconds + review_seconds + :share`.
- `InvoiceInboxConfirmWork` is unchanged (`link()` runs before `complete()`, which commits inside `InvoiceCompletionService`, so the freeze goes after the commit).
- `InvoiceInboxTelemetry.properties` (~78) adds the three values.
- `NeoTelemetryService` / `NeoTelemetryEvents` (~279 javadoc): allow-list changes.
- Everything stays behind `InvoiceInboxFlag.isEnabled()`. No shared NEO service gets inbox identity logic.

## 4. API contracts

### New: `POST /sws/neo/invoice-inbox/review-time` (REST only)

Request:

```json
{"entries":[
  {"id":"<32hex>","ms":41230,"source":"panel"},
  {"id":"...","ms":3100,"source":"upload"}
]}
```

Response (200):

```json
{"applied":1,"ignored":1,"results":[
  {"id":"...","outcome":"applied"},
  {"id":"...","outcome":"ignored","reason":"confirmed"}
]}
```

Order of checks:

1. Flag off -> 403 `feature_disabled` (`InvoiceInboxUploadEndpoint.featureDisabled()`).
2. `NeoAccessHelper.hasWindowAccess(WINDOW_ID,"POST")` else 403 `access_denied`.
3. Body 1-50 entries, `ms` a finite integer >= 0, `source` in `{panel, upload}`, body <= 16 KB; else 400 `invalid_request`.
4. Per entry: `ad_client_id IN readable clients` else `not_found`; `isWritableOrganization` else `org_not_allowed`; duplicate ids are summed per source before the cap.

Caps (clamp, never reject): panel <= 300000 ms per report; upload <= 600000 ms per document; lifetime ceiling `review_seconds <= 14400` via `LEAST(review_seconds + :delta, 14400)`.

Statement:

```sql
UPDATE etgo_incoming_document
   SET review_seconds = LEAST(review_seconds + :s, 14400)
 WHERE id = :id
   AND ad_client_id IN (:clients)
   AND status IN ('PROCESSING','PENDING_REVIEW','READY','ERROR')
   AND review_seconds IS NOT NULL
```

If nothing was updated, re-read for the reason: `confirmed`, `discarded` or `not_measured`. PROCESSING must be accepted (the upload share arrives while documents are still being read). One transaction per request.

**Stale-token risk solved by design.** `InvoiceInboxEditGate.isStale` (~159) compares the client token with `row.getUpdated()`; the native UPDATEs (review, extraction fragments, freeze) never set `updated`/`updatedby` (same as `WorkStore.claim`/`storeExtracted`), so a review ping never causes 409 `stale_document`. Lost-update safety: every DAL writer of the row (Apply 410, MarkReviewed 127/145, ConfirmWork 491, Processor 416/437) takes `FOR UPDATE` before loading. Rule to document: any future DAL writer must lock before loading.

**Why a built-in endpoint and not `.../header/{id}/action/review-time`:** it handles many documents per call; action runs emit `neo.write.completed` (neo-headless.md ~9871), so a 30 s ping would pollute usage telemetry; precedent: the upload and reprocess built-ins.

### Changed: `POST /sws/neo/invoice-inbox/header/{id}/action/confirm`

Body: `{"updated":"...","timing":{"shareMs":1830}}`.

- `parse()` allows the keys `updated` and `timing`; any other key still 400 `invalid_request`.
- Malformed `timing` (not an object, `shareMs` not finite >= 0) is IGNORED, never refused.
- `shareMs` is clamped to 600000.
- The server adds its own measured confirm duration (`confirm()` entry to after the commit, capped 600 s).
- Response unchanged.
- **Deploy-order constraint:** an old backend answers 400 to a body carrying `timing`, so the backend must be live before the SPA ships.

## 5. Telemetry

Event `backend_invoice_inbox_document_confirmed` gains `extraction_seconds`, `review_seconds`, `processing_seconds`.

- Type Double rounded to 1 decimal (`BigDecimal.setScale(1, HALF_UP)`).
- All-or-nothing: included only when all three are non-null and each within 0-86400; otherwise all three are omitted.
- `NeoTelemetryService`: add the three keys to `SAFE_PROPERTY_KEYS` (~225-300) and to `buildNumericBounds()` (645-674) as `NumericBounds(0, 86400)`; without both, the sanitizer drops them silently.
- Do not reuse `durationMs` (milliseconds, other semantics).
- Not added: `internal` and `tenant_type` (keeps the sibling KPI population).

## 6. SPA

Path: `schema_forge/tools/app-shell/src/windows/custom/invoice-inbox/`.

- **`invoiceInboxReviewClock.js`** (new, pure, `node --test`): `createReviewClock({now, idleMs:120000})` with `start(id)` / `activity()` / `pause()` / `resume()` / `switchTo(id|null)` / `take()` / `restore(entries)`; uses `performance.now()`; implements the D5b gap rule above.
- **`useInvoiceInboxReviewTimer.js`** (new hook) mounted in `InvoiceInboxPage.jsx` with `review.openId` and `apiFetch`:
  - An effect on `openId` credits the previous document and starts the new one (covers close, silent close after reprocess/discard, goPrev/goNext, auto-advance after confirm via `useAdvanceAfterConfirm`).
  - Flushes every 30 s while open; on switch/close; on `visibilitychange` hidden (reuse `useDocumentHidden` from `useProcessingRowsPoll.js:14-24`, exported); on `pagehide` and unmount (keepalive).
  - A failed non-keepalive flush is restored and merged into the next.
  - Exposes `activity`, `flush()` (awaitable) and `settled()`.
- **`InvoiceInboxReviewDrawer.jsx`**:
  - New prop `onActivity` wired as React capture handlers on `DialogPrimitive.Content` (~136): `onPointerDownCapture`, `onKeyDownCapture`, `onWheelCapture`, `onScrollCapture`.
  - New prop `onBeforeConfirm`: the confirm callback (~113) awaits it before `confirmEditor()`.
  - Panel confirm sends no timing; `useInvoiceInboxReviewEditor.confirmNow` (330-357) is unchanged.
- **Batch confirm:**
  - `useInboxConfirmFlow` (`InvoiceInboxPage.jsx` 192-205) records `openedAt` in `open()`; `run()` awaits `timer.settled()` then `confirm(rows,{dialogMs})`.
  - `useInvoiceInboxConfirm.confirm` computes `shareMs = round(dialogMs / targets.length)` after `filter(isConfirmableRow)`.
  - `runConfirmQueue` (66-82) -> `confirmRow(apiFetch,row,{shareMs})` (23) -> `confirmInboxDocument(apiFetch,id,null,{shareMs})` (`invoiceInboxApi.js` 263); the body gets `timing` only when `shareMs > 0`.
- **Upload** (`useInvoiceInboxUpload.js`):
  - The operation starts at the first enqueue when idle (active==0 and queue empty); files enqueued meanwhile extend it; it ends when pump's `finally` leaves active==0 and queue empty.
  - N = documents accepted (rejected, failed, aborted, no-id files excluded).
  - Send `reportReviewTime(entries: ids.map(id => ({id, ms: round(T/N), source:'upload'})))`.
  - On unmount mid-operation send what is known with keepalive.
- **`invoiceInboxApi.js`:** `REVIEW_TIME_PATH='/review-time'`; `reportReviewTime(apiFetch, entries, {keepalive})`: chunks of 50, POST, `timeout:0`, `on401:'ignore'`, keepalive when body <= 60 KB (precedent core `usageClient.js`); `apiFetch` only, never `fetch` or `sendBeacon`.
- **i18n:** no visible strings, no locale keys. `schema_forge_core`: no change.
- The `invoice-inbox` flag gates everything; run `make flag-debt` before delivering and register accepted deviations with the `feature-debt` skill.

## 7. etendo-kpis

Repo checkout: `/Users/jortolano/intellij/.worktrees/ETP-6615-kpis` once created; base `main`.

- **`src/kpis.js`:** right after `eng_invoice_inbox_without_adjustments` (line 18) add `['eng_invoice_inbox_processing_time','seconds','30d','mixpanel']` (principal) plus children (5th element = principal): `eng_invoice_inbox_processing_vs_manual` (percent), `eng_invoice_inbox_extraction_time`, `eng_invoice_inbox_review_time`, `eng_invoice_inbox_processing_time_unadjusted`, `eng_invoice_inbox_processing_time_adjusted` (seconds). The `eng_` prefix lands in product-usage.
- **`src/sources/mixpanel.js`:**
  - `reports.invoiceInboxProcessingTime = { type:'insights', id: null }` (while null the KPI is N/D "saved report not created yet").
  - Constant `INVOICE_INBOX_MANUAL_REFERENCE_SECONDS = 72` (D2, hardcoded for now; target derived /2 = 36).
  - Series contract: Value, Denominator, Extraction, Review.
  - One cached `invoiceInboxProcessingMetrics()` query (README count 68 -> 69).
  - Parse the true/false segments of the `adjusted` breakdown and compute overall values weighting by per-segment Denominator: `sum(avg_s*n_s)/sum(n_s)` (no dependency on `$overall`).
  - N/D (never 0) when id is null, the response is malformed, or sum n = 0. Message: no confirmed document carries processing times yet; recorded only for documents processed after ETP-6615 shipped.
  - Add ids to the supported list (~701) and a case near 1715.
  - The message states the verdict "meets target (< 36 s)" or not, and the % vs 72 s.
- **`src/kpi-formulas.js`** (Spanish): entries next to line 94:
  - Expression `P = Σ T / N`; N = confirmed events with `processing_seconds` in the window; T = extraction + review (with prorated share of upload and confirmation).
  - "Cumple si P < 36 s (50 % de la referencia manual de 72 s)"; child `100 × P / 72`.
  - Explanation of population (production, `internal` not true, no `tenant_type`), the note that the saved report's "last 30 days" includes today (the sibling uses 30 complete UTC days), and the N/D rules.
- **`workbench/app.js`** labels (line 50, Spanish).
- **README:** new section "Invoice Inbox processing time (ETP-6615)" after line 346 and query count 68->69 at line 109.
- **`docs/mixpanel-saved-reports.md`:** row, contract, history.
- **`docs/mixpanel-reports/etp-6615.json`:** versioned report definition (after the report exists, like `etp-6230.json`).
- **`data/roadmap-analysis/3.json`:** refreshed via `skills/analyze-roadmap-kpis` (never hand-edit generated `data/features` snapshots).
- **Report to create LATER** (needs the user's explicit OK, remote write) in Mixpanel project Etendo Go 4026645, workspace 4522831 (EU):
  - Name: `ETP-6615 · Invoice Inbox processing time (30d)`; Insights on `backend_invoice_inbox_document_confirmed`.
  - Metrics: Value = Average of `processing_seconds`, Denominator = Total events, Extraction = Average of `extraction_seconds`, Review = Average of `review_seconds`.
  - Report filters: `environment = production`, `internal != true` (null-safe), `processing_seconds` is set; breakdown `adjusted`; range last 30 days, unit day, bar chart; optional dashboard `ETP-6615 · Invoice Inbox KPIs`.
  - Only after backend + SPA are live and at least one non-internal confirmation carries `processing_seconds`.

## 8. Edge cases (expected behavior)

1. Reprocess after a successful read: extraction = pass1 + pass2, review kept, `reviewed` reset as today.
2. UNREADABLE then reprocess OK: the failed pass time is added too (D3).
3. `failOrRelease` non-final: row stays PROCESSING, clock keeps running. Same for a release for an OCR retry (the retry wait counts).
4. Sweeper `failExhausted`: full wall time since the last start.
5. Row created before the deploy (D4): NULLs propagate, event without times, KPI N/D, never 0.
6. Confirm fails then retry OK: nothing frozen on failure; review time in between accepted (ERROR); retry freezes once and emits once.
7. Lost response / double click: second request answers `alreadyConfirmed`, no freeze/event/change.
8. Review ping or pagehide keepalive after CONFIRMED/DISCARDED: ignored (`confirmed`/`discarded`), `updated` unchanged.
9. Review ping while editing: the next apply/confirm with the old token is not stale.
10. Idle > 2 min with the panel open: that whole gap is discarded (D5b); a click resumes counting.
11. Tab hidden 10 min: paused at hide; showing counts as activity.
12. Batch of 5 with 1 failure: each confirmed document gets `dialogMs/5` + its own server duration; the failed one gets nothing, its retry counts its own.
13. Upload of 6 files, 2 rejected: N = 4, each T/4; files dropped mid-operation extend T and N.
14. Upload share arrives after the document was confirmed: ignored (rare, accepted).
15. Same document in two tabs: times add up (overcount), mitigated by the per-report cap and the 4 h ceiling.
16. Absurd client value (`ms` 9e9): clamped; an event value over 86400 s omits all three properties.
17. Network down during a flush: entries restored and merged into the next flush; a failed keepalive at pagehide is lost (<= 30 s).
18. Post-commit freeze fails: document confirmed without times, warn log, event sent without times; still counts in the sibling KPI and is excluded from this one.

## 9. Test plan by owner

### tester-go (JUnit, `@covers`, extend first)

New classes are registered in `src-test/cells/compras.txt`.

- `InvoiceInboxWorkStoreIntegrationTest`: `fail` / `failOrRelease` final / `failExhausted` add time and clear start; the release branch and `releaseForRetry` do not (row stays PROCESSING, clock keeps running); a claim never touches the clock (queue wait counted); legacy NULL stays NULL; `updated` unchanged.
- `InvoiceInboxProcessorTest`: `closeExtraction` called on `persist` and `persistReprocessed` after the flush, not when `lockIfProcessing` is false.
- `InvoiceInboxIntakeIntegrationTest`: new row has start set and 0/0.
- `InvoiceInboxReprocessTest` + SQL-effect check: claim restarts the clock and keeps the sum.
- `InvoiceInboxConfirmTest`: timing accepted; malformed ignored; unknown key still 400; freeze called once after commit with share + server time; not called on `alreadyConfirmed` or failure; telemetry receives the times.
- `InvoiceInboxConfirmIntegrationTest`: processing = ext + review + share; second confirm changes nothing; review-time after confirm ignored.
- `InvoiceInboxTelemetryTest`: rounding; all-or-nothing.
- `NeoTelemetryServiceTest`: allow-list and bounds.
- `NeoBuiltInEndpointHandlerTest`: review-time route.
- `InvoiceInboxEditGateTest` / integration: token stays valid after review-time.
- NEW `InvoiceInboxReviewTimeTest` and `InvoiceInboxReviewTimeIntegrationTest`: parse, caps, duplicates sum, flag/access refusals, status reasons, PROCESSING accepted, `IS NOT NULL` vs `LEAST` trap.

### tester-functional (run `make find-tests` first)

- NEW `__tests__/invoiceInboxReviewClock.test.js` (node), covering the D5b cases listed above.
- NEW `useInvoiceInboxReviewTimer.vitest.jsx` (fake timers, visibility, pagehide keepalive, `openId` switch, flush before confirm).
- Extend `invoiceInboxApi.vitest.js`, `useInvoiceInboxConfirm.vitest.jsx`, `useInvoiceInboxUpload.vitest.jsx`, `InvoiceInboxReviewDrawer.vitest.jsx`, `InvoiceInboxPage.vitest.jsx`.
- Mocked e2e: `e2e/tests/flows/purchases/invoice-inbox-review-panel.mocked.spec.js` and `invoice-inbox-upload-and-status.mocked.spec.js` (read `docs/e2e-testing-guide.md` first).
- Guards `no-raw-fetch` and `auth-header-policy` must pass.

### etendo-kpis (node:test, fixtures only; reportIds seam ~1608-1663 of `test/collect.test.js`)

Null id -> N/D; sum n = 0 -> N/D never 0; weighted overall; verdict < 36 vs >= 36; % vs 72; five children; exactly one query; malformed response -> N/D; `KPI_FORMULAS` present; `parentProblems` empty.

## 10. Docs to update in the same change

- **com.etendoerp.go:**
  - `docs/neo-headless.md`: upload ~2410, confirm ~3097, KPI bullet ~3225, reprocess ~3302, new review-time subsection, columns note ~3228, rule "DAL writers lock before load".
  - `docs/backend-observability.md`: the events list (~25-50) is MISSING `backend_invoice_inbox_document_confirmed` today: add it with `adjusted`; numeric keys ~288-300 add the three keys, range 0-86400; event section.
- **schema_forge:** `docs/generated-custom-windows/invoice-inbox.md`: Upload 319, Confirm 434, Review panel 614, Telemetry 1151, Files 1169, four system fields under Data architecture 84.
- **etendo-kpis:** README, `src/kpi-formulas.js`, `docs/mixpanel-saved-reports.md`, `docs/mixpanel-reports/etp-6615.json`, workbench labels.

## 11. Work breakdown, deploy order, branches

**Track A, backend (com.etendoerp.go; one developer then tester-go).** A1 (model + `update.database`) unblocks B1.

**Track B, SPA (schema_forge; one developer then tester-functional).**
- B1: `decisions.json` + regen; needs the A1 columns in the local DB.
- B2: clock / timer / drawer / page / hooks / api / guide doc, in parallel against the section 4 contract.

**Track C, etendo-kpis (one developer, fully parallel).**
- C1: registry, collector with id null, formulas, labels, README, docs, tests (merges early; the KPI shows N/D).
- C2: small PR that sets the report id + versioned JSON after the report exists.

**Deploy order**

1. Backend merged and live.
2. SPA merged and live (never before the backend: the confirm `timing` key would get 400).
3. Confirmed documents produce events with times.
4. With the user's explicit OK, create the Mixpanel report (+ optional dashboard).
5. C2.

**Branches:** `feature/ETP-6615` in com.etendoerp.go and schema_forge (from develop; already created) and in etendo-kpis (from main). Commits `Feature ETP-6615: <imperative, <= 80 chars>`; NO `Co-Authored-By` trailer (Git Police rejects it); PR titles without quotes or apostrophes; PR/branch operations through Clerk.

## 12. Risks and corrections found while planning

- Confirm `parse()` rejects unknown keys, so adding `timing` creates the hard deploy-order constraint.
- review-time must accept PROCESSING.
- `property-name-contract.json` needs no change.
- `durationMs` must not be reused.
- The freeze goes after the commit and is idempotent through `processing_seconds IS NULL`.
- `visibilitychange` is also used elsewhere (no impact).

Open / accepted:

- D1b debt (register with the `feature-debt` skill).
- The saved report's "last 30 days" includes today vs the sibling's 30 complete UTC days (noted in the formula text).
- Verify the Insights response shape with a breakdown + aggregate property on the first live response and turn it into a fixture.
- The new built-in delegation branch in the shared `NeoBuiltInEndpointHandler` follows the upload/reprocess precedent.
- Upload share and extraction overlap in wall time (the KPI is a sum of components per the ticket).
- Same population as the sibling KPI (staff and demo tenants are counted).

## 10. Revision 2026-12-14: latency work, and the clock stays as the ticket defines it

A 20-document burst measured `extraction_seconds` p50 of ~260-300 s against an OCR call of ~25 s: the clock
includes the wait behind the 2 workers (the former default; now 4). An interim version made the clock measure
only the worker's time (start at the claim, stop at each release for a retry). The product owner DISCARDED it
and went back to the ticket's definition: extraction time is measured from the moment the PDF is uploaded
until the document leaves Processing (to Pending review or With error), so the queue wait is part of it.

- Start: the intake (upload) and the reprocess request, as in sections 1-3. The worker's claim does not touch
  the clock.
- Stop: every exit of PROCESSING (ready, needs review, error, sweeper failure), as in section 3. A release for
  a retry (OCR retry through `releaseForRetry`, the release branch of `failOrRelease`) is NOT an exit: the
  document is still Processing, the clock keeps running and the wait for the retry counts. A reprocess adds
  its run to the total.
- What the latency work does change (and keeps): the worker pool is configurable (default 4), the OCR budget is
  90 s, a timeout is retried immediately, a retry wait releases the pool thread (scheduler), `processingStage`
  (`reading` / `queued`) on the list, the `inbox-timing` log (`queue_ms` per pass) and the `claim()` alias fix.
  With 4 workers instead of 2 the KPI improves for batches because the queue is shorter, not because the clock
  changed; for a single document it is unchanged.
- The queue wait is not exposed separately: only the `inbox-timing` log carries it (`queue_ms`). There is no
  KPI step at deploy for the clock.
- etendo-kpis needs no change: its docs already define extraction as the sum of all reading passes of the
  document, which is what the clock measures again.
