# Document Printables

The GO app requests printable files through the authenticated report API. The report server
selects a trusted layout and calls a private jsreport service. The Java worker used by MCP and
the customer portal can also generate and store PDFs. When changing a printable, check every
app entry point below and the worker's published manifest. See the `/document-printables` skill.

## The three designs

| Design | Windows | Data and layout |
|---|---|---|
| Commercial | `sales-invoice`, `sales-order`, `purchase-order`, `sales-quotation` | NEO data and shared `DOCUMENT_TEMPLATE` with prices, discounts, tax and totals |
| Movement | `goods-shipment`, `return-to-vendor-shipment`, `return-material-receipt` | NEO data and a document-specific `movementTemplate` with quantities and a receiver signature, without prices |
| `print-*` artifact | A window outside the registry with an installed report contract | The artifact's SQL and `artifacts/print-<doc>/template.hbs` |

The first two designs live in `tools/app-shell/src/windows/custom/shared/printableSources.js`.
The registry selects the route. A failed request for a registered document never switches to an
artifact. Print visibility still comes from `hidePrint` and `hidePrintWhen` in `decisions.json`.

## Where the printables are used

| # | Entry point | What to check |
|---|---|---|
| 1 | Preview panel or modal | The window's `use*Pdf` hook uses the main attachment when the cache is eligible and current. A fresh request uses the record ID. |
| 2 | Download from the preview | The downloaded blob is the one on display. |
| 3 | Email from detail | The window action opens `SendDocumentModal` and supplies the PDF hook's current result and loading state (D20–D22). |
| 4 | Email from a grid row | `useRowEmailModal` or the window's own adapter passes the selected row to the PDF hook. Check the recipient and the attached file after changing rows. |
| 5 | Print from detail or a list selection | `DocumentPrintDrawer` previews one record at a time. `ListView` calls `printDocuments` for one paginated PDF, excluding known drafts (D12). |

Also check window-specific shortcuts such as `generateShipmentPdf`. The registry and the shared
request functions support callers outside React.

### Fast way to audit a window

```sh
W=sales-order
rg 'use.*Pdf\(|pdfBlobUrl=|pdfBlobLoading=|useRowEmailModal' tools/app-shell/src/windows/custom/"$W" artifacts/"$W"/custom
rg "$W|COMMERCIAL_DOC_TYPES" tools/app-shell/src/lib/docTemplateConfigApi.js tools/app-shell/src/windows/custom/shared/documentPdfRegistry.js tools/app-shell/src/windows/custom/shared/printableSources.js
```

## Authenticated report API (ETP-6775)

`tools/app-shell/src/lib/printables.js` uses `apiFetch` for same-origin POSTs with the GO
`__Host-go_session` cookie and `X-Go-CSRF`. Vite (dev and preview) and the production report server use
Core's shared handlers. The server checks the session, client, role and active organization.
The request cannot override the tenant or supply a renderer URL, template, CSS, helpers, recipe,
scripts or service credentials. There is no public renderer fallback or Vite proxy to jsreport.

`POST /api/reports/printables` accepts JSON with `kind`, `format` and the current locale
(`en_US`, `es_ES` or `es_AR`). A multi-record request for two sales orders looks like this.

```json
{"kind":"document","spec":"sales-order","recordIds":["A1","B2"],"format":"pdf","locale":"es_ES"}
```

| `kind` | Formats | Inputs and authorization |
|---|---|---|
| `document` | PDF, HTML | One of the seven registered specs and 1–100 `recordIds`. Each ID contains 1–32 ASCII letters or digits. The report server reads `GET /sws/neo/printable-data/{spec}/{id}` for each ID under the caller's session. NEO checks tenant, organization, window and exact tab membership. All records must pass. Only orders and quotations accept `showExchangeRate:true`. NEO resolves the rate. |
| `listing` | HTML, PDF, XLSX, CSV | `ReportDrawer` and the list's Export buttons, in the toolbar and in the selection bar (`ListDownloadMenu`), all through `contract-ui/listingExport.js`, send the window `spec`, display columns, scalar row values and `meta` with title and filters. NEO must grant the window and expose its primary entity. The server treats these values as display data and never uses them to look up records. Cells arrive as the text the grid shows, except numbers in XLSX and CSV (ETP-6745); the template prints text untouched. |
| `document-preview`, `listing-preview` | HTML | The template editor sends design settings. The server supplies sample data. |
| `model-349` | PDF | `use349Pdf` sends `spec:"fiscal-models"`, `meta:{year,period,contact,phone}` and editable operator rows with `key`, `name`, `nif` and `base`. NEO supplies the organization's identity. The server computes totals and prints a draft without filing it. |

The body limit is 16 MiB. Listings allow up to 10,000 rows, 256 columns, 500,000 cells and
100 filters. Model 349 accepts up to 10,000 rows. `printableSettings` forwards only `variant`,
`color`, `font`, `fontSize`, `rowStripes`, `showLogo` and `footerText` for layouts that use them.
See Core's `docs/report-query.md` for the field limits and validation rules.

**Trusted rendering.** `templates/reports/printables.js` builds the renderer payload after
authorization. It uses the shared document sources and packaged dictionaries, `listingTemplate.js`
and `listingCss.js` for lists, and `model349Template.js` for Model 349. For multiple documents,
`paginated` repeats the trusted body with each record's data, labels and QR and inserts page
breaks. The browser receives a finished file. It never concatenates HTML from document requests.

### Email, navigation and failures

- For a registered document, the drawer's Print and Download reuse the current PDF. Changing
  records or closing the drawer invalidates the request. A late response cannot replace the new
  preview or trigger a download for a previous record.
- In `SendDocumentModal`, a supplied `pdfBlobLoading` means the caller owns generation. A generic
  modal without a supplied PDF or loading state requests its own registered PDF once. A pending
  or failed PDF disables Send and Download. A failed hook never triggers an artifact or second
  render. Preview, Download and the default pre-send upload share the same blob.
- `documentEmailSend.js` uploads that PDF as the record's main attachment before calling
  `POST /sws/neo/email-contracts/{window}-send/send`. An upload failure or missing attachment
  mapping for a supplied PDF stops the send. Changing the window, record, API base or login
  revision resets the editor and recipients. Cleanup aborts a pending send, also when the token
  or PDF URL changes. If the record changes during upload, the upload may finish on the original
  record, but the old editor never submits the subsequent email command. Cancellation cannot
  undo an already accepted command.
- Invalid input or excess size returns 400 or 413. A missing session returns 401. CSRF or access
  denials return 403. Renderer failures return a sanitized 502. If Vite cannot load the required
  Core modules it returns `503 REPORT_SERVICE_UNAVAILABLE`. The UI reports a localized error
  without echoing the renderer response body and rejects a PDF with the wrong content type.
- For a list preview only, a network or server outage can show escaped display values locally
  with exports disabled. Client errors, including authorization failures, stay visible.

## The server-side render (ETP-6013)

MCP can request a PDF after a successful Complete or when a stored copy is missing or stale.
The customer portal reuses that worker under the link sender's identity (D26, D28 and D29).
The app's report API reads the same Java data builders without creating an attachment. Its
preview and email flows handle storage separately.

```text
printableSources.js ──► templates/reports/printables.js ──► private jsreport
       │                    ▲
       │                    └── NEO printable-data (authenticated record)
       └──► printables-publish.js ──► dist/printables/<document>.json
                                           │
                           NeoPrintableTemplates + Java data ──► private jsreport
```

The Java worker loads the trusted manifest from the configured manifest directory or the
app's `/printables` path. Only manifests use this app location. The worker needs a separate
private renderer origin and credentials. It checks window and attachment write access and the
active parent organization before rendering. After the HTTP calls it rechecks the caller,
record, tab, write access and current attachment under the document lock. It leaves an
unrecognized main filename untouched, including a PDF named after a previous document number.
See GO's `docs/neo-headless.md` §4.12.38.1 for configuration and storage rules.

Keep `printableSources.js` importable from Node without React or path aliases. The app build
publishes the manifest and the report-server image packages the corresponding sources.
Deploy them together. Java caches manifests for one minute. During that interval a file made
with the previous layout may be newer than the build timestamp and pass the SPA cache check.
`printableSources.vitest.js` verifies manifest and server template parity. It shares data fixtures
with GO's `PrintableDataTest`, except for the server-only keys `customerTaxId` and `taxRows` of the sales documents.

## Criteria any change must meet

1. Check the five entry points above, including both email paths and a multi-record selection.
   Compare like-for-like settings and inspect the file that gets attached.
2. Keep fiscal content in the shared template and check the independent artifact where present.
3. Reuse the established formatters and QR builders. Keep the Java data contract and fixtures in sync.
4. Keep button visibility in the window's decisions and enforce permissions on the server.
5. Distinguish a cached result from a fresh render using the `[pdf]` console lines and the report
   request in the network panel. A cache hit can hide a broken renderer.

## The PDF cache, and how it is invalidated

**Write** (`GenericPreviewModal.jsx`): opening the preview of a **non-draft** document uploads
the freshly rendered PDF as a real `AD_Attachment` and marks it *main*
(`C_File.EM_ETGO_IsPreviewMain='Y'`), once per document. Introduced by ETP-4315 to stop
re-rendering on every open.

The **draft gate** (`storeCondition: documentStatus !== 'DR'`; for quotations, "under evaluation
and beyond") survives the invalidation below on purpose — it is not a stand-in for it. A draft
has no document yet, and the marked attachment is the record's document: caching one would put a
provisional PDF in the "Adjuntos" tab and, since every edit invalidates, upload a fresh
attachment on essentially every open. The gate is about *whether the record has a document*;
invalidation is about *whether the stored one is current*.

**Reading the cache.** When the marked attachment is current and the preview allows a cache hit,
`pdfUtils.js` → `fetchCachedBlob` returns the file without making a render request.

**Invalidation: by timestamp, since ETP-4787.** `fetchCachedBlob` compares when the cached
attachment's contents were written against the record's own `updated`; a file written *before*
the record's last change is ignored and the PDF is re-rendered. Nothing has to remember to evict
anything — whoever modified the record already moved `updated`.

"When it was written" is the attachment's own **`updatedAt`**, not `uploadedAt`, and that detail is
load-bearing: when a record already has a marked attachment the backend **overwrites that row in
place**, so `uploadedAt` (its `creationDate`) keeps pointing at the very first render while the
bytes are current. Comparing against it never converged — every open paid a re-render *and* an
upload, forever. Only running it against a live instance surfaced this; the unit tests were happy.
(`uploadedAt`/`createdAt`/`creationDate` remain as fallbacks for a payload without `updatedAt`,
not as alternatives: DAL stamps `updated` on insert too, so it is always the right answer when
present.)

```
lib/attachmentFreshness.js   isCachedRenderingStale(attachment, recordUpdated, buildEpochMs, brandingUpdated)
   │    ├── isAttachmentStale       : the record changed    (ETP-4787)
   │    ├── isRenderedByOlderBundle : the renderer changed  (ETP-5125)
   │    └── isOlderThanBranding     : the company branding changed (ETP-5541)
   ├── pdfUtils.js  → fetchCachedBlob   : stale ⇒ return null ⇒ render fresh
   └── useMainAttachment.js             : stale ⇒ storedFileIsStale: true
          └── GenericPreviewModal       : re-uploads the fresh blob (replaces the stale row)
```

`isCachedRenderingStale` is the predicate production code calls — **never one of the two
halves directly.** `isAttachmentStale` stays exported as the record-vs-file comparison
ETP-4787 shipped (and as its own spec); a consumer left on it would invalidate on one
half only, which is precisely the asymmetry that makes this bug class so confusing.

Both halves are needed. Without the second one the check would be permanent: the read side
would re-render on every open and nothing would ever refresh the cache, since the auto-store
only fires when *no* file is stored. `uploadAndMarkMainAttachment` deletes the previously
marked attachment in the same transaction, so the replacement converges after one open.

**How `updated` reaches the client.** `Updated` is an AD *column* on every table but not an AD
*field*, so `push-to-neo` cannot register it and no window can declare it in `decisions.json`.
`NeoFieldFilter.ALWAYS_READABLE_KEYS` therefore exempts it from GET filtering — read side only:
the same `includedFields` set gates `filterCreateRequest`, and a client that could write its own
`updated` could defeat the check. Each preview then passes it down as
`cacheConfig.recordUpdated` / `attachmentConfig.recordUpdated`.

**Everything about this is fail-open.** A missing or unparseable `recordUpdated` — a window that
does not pass it, a backend without the exemption — reads as "fresh", so the cache behaves
exactly as it did before ETP-4787 rather than silently switching itself off. The comparison is
strict, and both timestamps are truncated to whole seconds on the wire, so an edit landing in the
same second as the upload reads as fresh.

**Two windows deliberately opt out** by passing no `recordUpdated`: purchase-invoice and
goods-receipt. Their attachment slot holds the *counterparty's* own document (the OCR source, the
supplier's delivery note), not a cache of something we rendered — no edit of ours can make it
stale. They also pass no `sourceBlob`, so the write half cannot fire either: two independent
guards, because the failure mode here is overwriting a real user file. **That opt-out is
load-bearing for every future invalidation rule added to this module — keep new checks behind the
`recordUpdated` guard, never above it.**

return-material-receipt used to opt out here too, for the same stated reason (its attachment
slot held the customer's signed return receipt via `attachmentConfig`). ETP-5124 removed that
upload slot from the preview panel entirely — see D18 — so the reason no longer applies, but the
window still passes no `cacheConfig`/`recordUpdated` today; the fix reverted the panel to render
the system PDF fresh on every open, same as before ETP-4315 ever shipped, deliberately without
adopting the caching layer its sibling `return-to-vendor-shipment` already has. See D18 for why.

The bug this closes:

1. the document is completed → the preview is opened → a PDF is cached
2. something changes it (e.g. classic writes the Verifactu QR URL at *Registro de Facturación*
   time, **after** completion)
3. the preview kept serving the cached PDF — without the QR — forever

A panel can send the current preview, including a cache hit. A separate row or detail email
hook and the print drawer request a fresh PDF. The standard send flow writes the selected
PDF before submitting the email command. A commercial preview with saved design settings
bypasses the attachment read (D27).

Two accepted consequences, both deliberate:

- a change made by **raw SQL** does not move `updated`, so it will not invalidate the cache. That
  is the responsibility of whoever writes raw SQL, not of this mechanism.
- `updated` changes on *any* edit, so the cache is invalidated often. Regenerating more often is
  the desired trade-off: serving a stale document is worse than re-rendering.

**A child write that changes a printed figure must move the parent's `updated`** — a write to a
child table alone does not. The invoice's "Exchange rates" tab is the worked example (ETP-5657,
verified against the code): the dual-currency total prints from the header's
`eTGOCurrencyRate`, never from the `C_Conversion_Rate_Document` row. Adding or editing a rate row
works only because `InvoiceExchangeRateHandler.syncHeaderCurrencyRate` sets that header field and
saves the invoice through DAL, so `OBInterceptor.onFlushDirty → onUpdate` stamps
`C_Invoice.updated`, and both cache halves (`useInvoicePreview` and `InvoicePreview`'s
`attachmentConfig`) see the cached file as older. Before ETP-5657 the add path skipped that sync
and the printed rate silently stayed on the old value. Deleting a non-draft invoice's rate is
refused server-side, so it never has to invalidate anything.

### The second cause: the renderer changed (ETP-5125)

A rendered PDF is a function of **four** inputs — the record's data, the template, the
labels/locale and the Handlebars helpers. The timestamp check above covers only the first. The
other three live in the code, where a change moves **no timestamp at all**, so a completed
document cached under the previous design kept serving it forever.

That is exactly how ETP-5125 was observed: the tax labels were fixed, but a sales order whose
preview had been cached minutes earlier still printed `IVA%`. The cached file on disk proved it —
it carried the *new* template (the currency row was there) with the *old* dictionary
(`invoicePdfCurrency USD`, the raw key). Print and email looked correct the whole time, because
neither reads the cache.

**Bundle identity is the signal.** `vite.config.js` injects the build instant
(`__RENDERER_BUILD_EPOCH_MS__` → `RENDERER_BUILD_EPOCH_MS`). The SPA refreshes an older file
on the next eligible preview and caches the replacement. The timestamp tracks the frontend
build. Changing only the report-server image or the Java builder leaves that signal unchanged.

Three properties worth knowing before touching it:

- **It is inert outside a Vite build.** The constant reads `0` under plain `node --test` and
  under Vitest (whose `vitest.config.js` is a separate config with no `define`), so the whole
  check disappears and no unit test changes behaviour. Same fail-open bias as the rest of the
  module — which also means a **renamed or dropped `define` silently disables it**, with no error
  anywhere. `src/lib/__tests__/rendererBuildEpoch.vitest.js` exists to catch precisely that.
- **It over-approximates on purpose.** A deploy that leaves the template untouched also
  invalidates. The cost is one cold cache per deploy, which is the same trade already accepted
  for `updated` just above. The exact alternative — a fingerprint of the renderer stored beside
  the attachment — needs a metadata field on the upload (the multipart carries only `file`), and
  the only free-text column that round-trips, `C_File.TEXT`, is user-editable in the Adjuntos
  tab. Rejected: it changes the upload path the OCR flow and the Adjuntos tab share.
- **It does not help during a live `make dev` session.** `define` is evaluated once per Vite
  process, so the epoch is the dev-server *boot* time: editing a template while the server runs
  invalidates nothing. Restart `make dev`, or unmark the attachment (see §3 of the
  `/document-printables` skill). This is the case that will still waste an afternoon.

### The third cause: the company branding changed (ETP-5541)

The issuer block of every printable — logo, organization name, tax ID, address — comes from
`GET /sws/neo/session`, not from the record. Uploading a new logo on the Organization screen
touches only `AD_OrgInfo` / `AD_Image`, so no record's `updated` moves and, before ETP-5541,
every cached PDF kept the old logo.

The session now carries **`brandingUpdated`**: the latest `updated` among `AD_Org`, its
`AD_OrgInfo`, that info's `C_Location` and the resolved logo `AD_Image` (all on the same database
clock as the attachment's `updatedAt`). Both halves of the cache (`fetchCachedBlob` and
`useMainAttachment`) fetch it in parallel with the marked attachment's metadata, and
`isCachedRenderingStale` treats a file written before it as stale. The `[pdf]` console line reads
`company branding updated …` for this case.

- **Only for opted-in windows.** The session is asked for only when the window passes
  `recordUpdated`; purchase-invoice / goods-receipt never pay the round trip and can never be
  invalidated by it (the same load-bearing guard as ETP-5125).
- **Fail-open.** A failed session fetch or a backend without the field reads as "branding
  unknown" and invalidates nothing.
- **Over-approximates.** Any edit to the organization's info (e.g. a bank field on `AD_OrgInfo`)
  also invalidates — one cold render per document, the same trade as `updated`.

Which logo the session returns is decided in one backend place, `CompanyLogoResolver`
(com.etendoerp.go): the current organization's `AD_OrgInfo` logo, then the client's first
organization logo (by `AD_Org_ID`, the jsreport `resolveCompanyLogoDataUrl` criterion), then
`AD_ClientInfo` as the last resort. The customer portal's logo uses the same resolver. GO supports
one organization per tenant, so there is no per-document organization logo.

### Avoiding duplicate and stale renders

The five topbar actions for commercial documents and goods shipments request a PDF only while
Send is open. `usePdfGenerator` binds its result to the record, API base, session and cache inputs.
A new request immediately hides the previous result and reports loading until the new result
arrives. Cleanup revokes its object URL and ignores late responses. The email modal respects
that loading state even on the first render (D21–D22).

To verify the flow, open an edit form without opening a preview. There should be no document
render request. Opening Send for a fresh record should issue one `POST /api/reports/printables`.
Download and Send should reuse that PDF. Check the attachment upload separately from the email
command.

## Decisions on record

| # | Decision | Ticket | Why |
|---|---|---|---|
| D1 | The Verifactu QR encodes `C_Invoice.EM_Etvfac_Qr_Url` **verbatim**; we never rebuild the AEAT URL | ETP-4912 | classic owns it (`GenerateQR.encodeQR`), including the test/production host **and** the `ValidarQR` vs `ValidarQRNoVerifactu` choice |
| D2 | No AEAT URL → **no QR block at all**, never the internal fallback QR | ETP-4912 | a non-AEAT QR on a Verifactu invoice is wrong; and it makes a "is this document under Verifactu?" flag unnecessary |
| D3 | The QR label/caption are **hardcoded Spanish** | ETP-4912 | legal literals (Orden art. 20.1.b); classic's own AD messages carry an identical `en_US` translation |
| D4 | The VERI\*FACTU logo is **not** drawn | ETP-4912 | the article requires the phrase **or** the mark; the phrase alone complies, and no asset has to be sourced or versioned |
| D5 | QR geometry comes from the **AEAT spec**, not from classic's implementation | ETP-4912 | classic ships `margin: 1` (≈0.89 mm), below the spec's 2 mm minimum; and its placement (a prepended page) is not what the spec prefers |
| D6 | Preview actions reuse the current PDF via `pdfBlobUrl`. Generic Print uses the registry (D32). | ETP-4912 | A preview already has a blob. The generic drawer and list can start with only IDs. |
| D7 | `default_qr` is **not** read | ETP-4912 | it only governs whether classic's `PrintControllerHook` stamps the QR on the *classic* PDF; our render path is never stamped, so we must always draw it |
| D8 | Print changes **which template**, never **whether the button shows** | ETP-4912 | an earlier attempt added a per-window print button and set `hidePrint`, which meant re-deriving each window's `hidePrintWhen` by hand — and got quotation's four statuses wrong on the first try. Visibility stays in `decisions.json`; only the template resolution moved |
| D9 | Movement documents keep their own template. | ETP-4912 | Each shows quantities and a receiver signature without prices. The server selects the movement body by spec. |
| D10 | The generic `SendDocumentModal` requests a registered PDF when the caller supplies neither a PDF nor a loading state. | ETP-4912, ETP-6775 | A caller-owned render, even a failed one, never starts a second build or falls through to a different design. |
| D11 | The PDF hook runs on demand, not on mount | ETP-4912 | `InvoiceTopbarExtra` rendered a full PDF just for opening a completed invoice in edit mode. Now the id is passed only once a consumer opens |
| D12 | `ListView`'s multi-select `printDocuments()` excludes Draft (`documentStatus === 'DR'`) documents from the batch before rendering anything; if the whole selection is Draft, nothing is generated and an info toast (`printAllDraftExcluded`) is shown instead | ETP-5124 | generic, decisions-driven: the caller (`ListView`'s `toPrintableDocument`) forwards `documentStatus` only for rows that carry it — the same field every document window's `hidePrintWhen: { documentStatus: { notEquals: 'CO' } }` already reads — so a window without that grid field keeps printing everything unfiltered (fail-open) instead of breaking. Partial exclusion is silent by design (AC#6); only the all-Draft case needs a notice (AC#7). The single-document drawer print is unaffected — it is already gated at the button level by `hidePrintWhen` and never reaches this code path in a Draft state |
| D13 | The header supplies the document currency via `currency$_identifier`. | ETP-5125 | The print drawer and multi-print omit the optional exchange-rate display. The document currency must remain visible on every path. |
| D14 | An unresolved currency prints **nothing**; there is no fallback to the org currency (`session.currencyCode`) | ETP-5125 | Stating the wrong currency on a customer-facing document is worse than stating none. `resolveDocumentCurrencyCode()` returns `null` and the template guards on it |
| D15 | The commercial template's tax labels are **generic** ("Impuesto" / "Impuestos" / "Subtotal (sin impuestos)"), not "IVA" | ETP-5125 | The lines-table tax column prints the tax *name* (`tax$_identifier`, e.g. "IVA 21%"), so a `%` header was wrong; and non-IVA taxes exist. The on-screen `DocumentTotalsPanel` already said "Impuesto", so the PDF contradicted the screen |
| D16 | The cache is invalidated by **bundle identity** too, not only by the record's `updated` | ETP-5125 | A PDF depends on the template/labels/helpers as much as on the data, and changing those moves no timestamp — a cached document served the old design forever. Deliberately over-invalidates (one cold cache per deploy): the same "re-rendering beats serving stale" trade this cache already takes for `updated` |
| D17 | The invalidation marker is the **build instant**, not a hand-bumped constant nor a stored renderer fingerprint | ETP-5125 | A constant has to be remembered on every future template change (this repo has shipped the same formatting bug 3× for exactly that reason) and leaves a deploy-slip window. A fingerprint is exact but needs a metadata field the upload cannot carry, and the only free-text column that round-trips is user-editable in the Adjuntos tab |
| D18 | return-material-receipt's preview left panel reverted to the system-generated PDF (`leftPanel` + `PreviewPdfPanel`); the ETP-4408 customer-upload `attachmentConfig` slot is removed outright, not just hidden | ETP-5124 | PM (Valeria, with Emilio Polliotti) confirmed the original requirement was the Etendo-issued PDF, matching every other document window; QA (Isaías) rejected the ETP-4408 behavior. The customer's own return document is attached only via the generic Attachments tab now — it was never meant to *replace* the Etendo document, per the ticket. Deliberately did **not** adopt the `pdfCacheConfig`/`attachmentConfig` caching layer `return-to-vendor-shipment` uses for the same movement template: any record opened under the ETP-4408 code (2026-07-06 onward) may already carry a customer file marked as the main `M_InOut` attachment, and enabling the read-side cache today would serve that stale file back as a "cached PDF" — the same class of bug, through the cache path instead of the panel wiring. Revisit once a data check confirms no such attachments remain. The server-side render (D26) does not need that check: it never replaces a main attachment that is not an Etendo-generated PDF, so a receipt still carrying the customer's file as main gets no server PDF; the preview panel itself still renders fresh and reads no cache, unchanged |
| D19 | Both return windows have row and preview email actions backed by `return-material-receipt-send` and `return-to-vendor-shipment-send`. | ETP-5124 | Each caller supplies the current movement PDF. The return receipt summary uses the movement date. A source shipment reference is a GET-time enrichment. |
| D20 | The detail Send button uses `topbarSecondary`. Its modal stays in the window action and opens on `<window>:open-send-modal`. | ETP-5260 | The window owns the document type and the PDF hook. The generic secondary action controls visibility and order. |
| D21 | The five detail actions gate PDF generation on `showSend`. The modal respects the supplying hook's loading state through success or failure. | ETP-5308, ETP-6775 | Opening the form should not render a PDF. Opening Send should render at most one. |
| D22 | `usePdfGenerator` exposes only the result of the current request and releases old object URLs. | ETP-5308, ETP-6775 | Closing, reopening or switching rows must never reuse a stale preview. |
| D23 | Under the runtime Solo-Lectura tier every preview keeps **reading** the marked attachment (cached PDF / supplier document, Download) but never **writes** it: `attachmentConfig.readOnly` blocks the auto-store, the stale-cache overwrite, the drop zone and delete. Send (both email paths) is hidden; Print and Download stay | ETP-5205 | Print/Download only expose data the role can read (decision D1 of the ticket); Send mails the customer and uploads the PDF, and the auto-store is a write. `storeCondition: false` was rejected as the switch because it also disables the READ side (`useMainAttachment` becomes a no-op), which would drop the cached-PDF view and the Download gate. The backend refuses the same writes independently (`NeoAttachmentAuthorizer`, email-contract `authorize()`), so a Solo-Lectura cache is simply never refreshed until a full-access user opens the document |
| D24 | The printable logo comes from `AD_OrgInfo` (the GO Organization screen), with the client's first org logo and then `AD_ClientInfo` as fallbacks, resolved once in `CompanyLogoResolver` for both the session and the portal; a branding change (`session.brandingUpdated`) invalidates cached PDFs | ETP-5541 | The Organization screen saves to `AD_OrgInfo` but the session and portal read `AD_ClientInfo`, so uploaded logos never printed. `AD_ClientInfo` kept as last resort for tenants that never uploaded an org logo (user decision). Branding lives outside the record, so without the third staleness reason a completed document's cached PDF would keep the old logo forever |
| D25 | `SendDocumentModal` follows the Figma "Enviar" pop-up (SaaS-Etendo-2025, node 5832-58481): 1020px modal, a 496px gray preview pane where a PDF blob is shown by the shared `PdfViewer` (react-pdf) fitted to the pane **width** (24px top / 28px sides, cut by the bottom edge and scrolled) with the zoom bar top right and a `Maximize` fit icon; Download PDF is a pill in the footer left of Send (next to Close when email is off). The native `<iframe>` stays only for the HTML render of the `print-*` artifact when no blob exists | ETP-5598 | Chrome's built-in viewer drew dark side bands and scrolled horizontally. The ticket text asked for a centred bar and fit-to-page; the Figma design overrides it. The viewer only *displays* `effectivePdfUrl` — the same URL is still what Download saves and what `cacheDocumentPreviewFile` attaches, so the shown, downloaded and emailed PDF remain one file (ETP-4912). Colours are the exact Figma values, declared once as `--sf-*` tokens (light + dark) in `tools/app-shell/src/index.css`; global tokens are untouched. `PdfViewer` gains three opt-in props (`contentPadding`, `fitIcon`, `controlColors`) and is lazy-loaded so pdfjs is not pulled in by every `ListView` import; without those props it renders exactly as before for `InvoicePreview`/`GenericPreviewModal` |
| D26 | The Java worker renders a declared `MCP_CONFIG.pdf.print` document after MCP Complete or on demand. Its trusted manifest comes from `printables/<document>.json`. | ETP-6013 | An agent can obtain a PDF before a person opens the preview. New MCP PDFs default to `es_ES` or use the email language for a send. A current stored PDF keeps its original language. Supplier documents are never rendered and read-only callers cannot refresh the attachment. |
| D27 | Settings → Printable documents saves commercial and listing designs separately for the session organization. `doc-template-selection` gates the editor. Previously saved choices still apply in the app. | ETP-5988, ETP-6775 | `loadDocTemplateConfig` reads `/sws/neo/doctemplateconfig`. Commercial previews skip the cached PDF when settings exist. A save updates `brandingUpdated`. Designs include classic, compact and modern, with optional color, type and striping. The server escapes custom footer text. A configured list stripes rows only for `rowStripes:on` and can show the session logo. Clients cannot submit logo bytes or CSS. Movement and artifact layouts remain independent. |
| D28 | The portal reuses the Java worker on a missing PDF via `NeoPrintAfterComplete.renderAndWaitAs`. | ETP-6209 | The portal session identifies the link and client. Rendering uses the link sender, an active role, the document organization and the link language. If no PDF can be provided the portal returns 404 and displays the data sheet. |
| D29 | The portal checks the document and branding timestamps on `/pdf`. It requests a fresh PDF when either is newer than the main attachment. If regeneration fails it still serves the stored file. | ETP-6209 Part C | A confirmed portal decision changes the quotation status and notes. Reusing D28's render updates the PDF when possible. |
| D30 | A rejected quotation (`CJ`) prints one observation line "Motivo: <reason>" (`labels.rejectReason`, `quotationPdfRejectReason`): the tenant's reject reason (`rejectReason$_identifier`) when the seller has set one, else the customer's portal reason (with the "Otros" text) read from the portal's note line, which is removed from `notes` so "Motivo" never appears twice. Built in `buildQuotationData` (`quotationNotesAndRejectReason`) and its port `QuotationPrintableData.notesAndRejectReason`; the template row lives in the shared commercial template's observations block and renders only when `rejectReason` is set. **The tenant's internal reason is visible to the customer** (this PDF is the portal download and the email attachment): accepted explicitly by the user. The note's opening words in `emails_*.properties` are read by both builders. Editing the reason moves the record's `updated`, so every cached copy goes stale and re-renders (preview D16 path, portal D29, MCP D26) | ETP-6209 Part C (Jira 149518 point 5, user decision 2026-11-16) | One reason on the document the customer keeps, with the seller's own reason taking precedence once set |
| D31 | A sales invoice prints the **TicketBAI** QR (`EM_Tbai_Url`, with the identifier `EM_Tbai_Idtbai` above it) when that URL is filled, else the VERI*FACTU QR, else none — never both, in all three print paths (SPA, `SalesInvoicePrintableData`, `print-sales-invoice`) | ETP-6598 | The systems are mutually exclusive by territory and the TicketBAI URL only exists once the invoice was sent to a Diputación, so data presence decides without reading the fiscal configuration. Same geometry as D5 (40 mm, level M, inside TicketBAI's 30–40 mm range); the URL is encoded verbatim like D1. The identifier and QR layout follow classic's `TBAI_Invoice.jrxml`. See "The sales invoice's fiscal QR" |
| D32 | The SPA submits bounded print requests through the authenticated report API. Trusted servers own all renderer payloads. | ETP-6775 | The browser carries no renderer credentials. The server authorizes every document before rendering the batch. App, MCP and portal share the Java data builders for registered documents. |
| D33 | The sales documents (invoice, sales order, quotation) print the customer's tax ID and one totals row per tax ("IVA 21 %", "Retención 1 %"); the purchase order is unchanged. They fall back to the single "Impuestos" row when the breakdown is missing or does not reconcile. The data is built only in Java | issue #471, ETP-6991 | RD 1619/2012 art. 6.1 requires the recipient's tax ID, the rate and the VAT amount shown separately; a summed VAT and withholding hid both. A wrong breakdown is worse than none, hence the reconciliation check |

**Normative order for any conflict: the AEAT spec > the ticket's example images > classic's
implementation.** Applied three times in ETP-4912 (quiet zone, font size, placement).

## Anatomy of a printable

Registered documents use `PRINTABLE_DOCUMENTS` in `printableSources.js`. Each commercial
entry selects the shared template and its own label overrides. Movement entries supply a
document body and label keys. The API gets record data from the matching GO builder.

### Customer tax ID and tax rows of the sales documents (issue #471, ETP-6991)

The customer card prints `customerTaxId` under the name, with `labels.taxId`, only when it is filled. The totals block prints one row per entry of `taxRows`:

| Stored tax | Row label (es_ES) |
|---|---|
| Category starting with `IVA`, `IGIC` or `IPSI` | `IVA 21 %` |
| Withholding (`IsWithholdingTax`) | `Retención 1 %` (`labels.withholding`) |
| Equivalence surcharge (`EM_Obspti_Isequivalentcharge`) | `Recargo de equivalencia 5,2 %` (`labels.equivalenceSurcharge`) |
| Any other category | the stored tax name, no rate appended |

This applies to the sales invoice, the sales order and the quotation. The purchase order's data carries neither key, so it
prints no vendor tax ID and the single `labels.tax` row.

GO's `NeoPrintableTaxes` merges equal labels, puts withholdings last and skips zero rows that are not a real 0 % or exempt tax.
With no rows, rows that do not add up to grand total minus net, or a backend without the key, the template prints the single
`labels.tax` row with `taxAmount`. On a draft with a total discount still pending, GO first discounts the net, the tax rows and
the total discount row so that the column adds up to the grand total the screen shows. The tax rate and the line and total
discount percentages use the `formatPercent` helper (instance separators, up to 4 decimals, no trailing zeros), defined only for
the commercial template. The JavaScript `build*Data` builders do not produce the `customerTaxId` and `taxRows` keys.

## The `print-*` artifact path

For an unregistered window with an installed `artifacts/print-<doc>/report-contract.json`,
the drawer uses `POST /api/reports/print-<doc>/render`. Send `params.documentId` for a single
record or `params.documentIds` for a multi-record PDF. The same 100-ID cap applies. The server
checks report access and verifies each ID through the primary NEO entity's list query, so
the relevant tab predicates apply before the report SQL runs.

The artifact's own `sql.header` supplies fields to `template.hbs`. `helpers.js` contains any
report-specific additions and `mock-data.json` holds examples. The Vite plugin and Core report
server use the same report helpers. Keep `templates/reports/helpers/report-html-helpers.js`
aligned with Core's `cli/src/report-html-helpers.js` except for the `report-i18n` import.
Core's `scripts/check-cross-repo-duplicates.mjs` checks that pair (ETP-6862). Port only the
relevant changes to avoid reverting unrelated fixes.

## Document QR codes

QR codes are **precomputed as plain data**, never Handlebars helpers (ETP-4908): Handlebars
compiles synchronously while `QRCode.toDataURL` is async, so the QR must exist before compile.
For `print-*` artifacts both report engines call `computeDocumentQrDataUrl(header)` and assign the result to
`header.qrDataUrl`; templates consume it as `<img src="{{header.qrDataUrl}}">`.

`buildDocumentQrText(header)` decides the **content**, and `buildQrEncodeOptions(header)` the
**encoding**, both keyed off the header — never off caller-supplied arguments, so a new render
path cannot get it subtly wrong:

| `header.qr_mode` | QR content | Encoding |
|---|---|---|
| `'verifactu'` | `header.verifactu_qr_url` verbatim; empty → **no QR at all** | 400 px, level `M` (AEAT spec) |
| `'ticketbai'` (ETP-6598) | `header.ticketbai_qr_url` verbatim; empty → **no QR at all** | same as `verifactu`: TicketBAI asks for an ISO/IEC 18004 symbol at level `M` between 30×30 and 40×40 mm, which the 40 mm VERI*FACTU encoding satisfies |
| anything else | internal pipe-string `T:…|N:…|D:…|BP:…|$:…|C:…|TID:…|S:…` | 120 px, margin 1 (historical) |

`computeDocumentQrDataUrl` returns `''` when there is nothing to encode. Templates must guard
on `{{#if header.qrDataUrl}}` so an empty result renders nothing rather than `<img src="">`.

The `D:` part of the internal pipe-string is the first 10 characters of the header date, so it needs
the date as text: report pools return SQL dates as `yyyy-MM-dd` / `yyyy-MM-dd HH:mm:ss`
(`reportPgTypes`, core `cli/src/report-db.js`; ETP-6100), giving `D:2026-01-05`. With a `Date` object
it encoded `D:Mon Jan 05`, without the year. Fiscal QRs carry no `D:` part.

Both fiscal modes go through one lookup, `FISCAL_QR_URL_KEYS` (`qr_mode` → header key) and
`fiscalQrUrlKey(header)`, so `buildDocumentQrText` and `buildQrEncodeOptions` treat every fiscal
mode alike: the URL stored by the classic module that owns the system is encoded as-is, never
rebuilt here.

Only `print-sales-invoice` sets `qr_mode` today: its header SQL emits `'ticketbai'` when
`em_tbai_url` is non-blank and `'verifactu'` otherwise (see "The sales invoice's fiscal QR" below,
and `docs/generated-custom-windows/sales-invoice.md`, § *Verifactu tax QR on the printable* and
§ *TicketBAI QR and identifier on the printable*, for the rules each implements). Adding a fiscal QR to another document means emitting `qr_mode` from
that report's header SQL, not special-casing the helper.

### The sales invoice's fiscal QR — TicketBAI or VERI*FACTU, never both (ETP-6598)

A sales invoice prints **at most one** fiscal QR, chosen from what its header carries:

1. **TicketBAI** when `C_Invoice.EM_Tbai_Url` is filled (written by `com.smf.ticketbai`
   `SynchronizeUtils` when the invoice is sent to a Diputación Foral): the QR encodes that URL and
   the TicketBAI identifier (`EM_Tbai_Idtbai`) is printed **above** it, as classic's
   `TBAI_Invoice.jrxml` does. No label or caption.
2. Otherwise **VERI*FACTU** when `EM_Etvfac_Qr_Url` is filled (D1–D5).
3. Otherwise no QR block at all (D2).

TicketBAI wins when both columns are filled (D31): the two systems are mutually exclusive by
territory (an invoice under a Basque foral regime is outside VERI*FACTU), and `EM_Tbai_Url` only
exists once the invoice was actually sent to a Diputación, so it is the stronger evidence of which
system the invoice belongs to. The choice is made by **data presence**, not by reading the fiscal
configuration.

| Path | Where the choice is made | Template inputs |
|---|---|---|
| Registered invoice through the app, MCP or portal | GO's `SalesInvoicePrintableData` selects the QR and `NeoPrintableCommons.fiscalQrDataUrl` encodes it. | `DOCUMENT_TEMPLATE` reads `ticketbaiQrDataUrl`, `ticketbaiId` and `verifactuQrDataUrl`. Absent values are JSON null. |
| `print-sales-invoice` artifact | The header SQL selects `qr_mode` and the shared report helper encodes the URL. | `template.hbs` reads `header.qrDataUrl`, `header.qr_mode` and `header.ticketbai_id`. |

GO requests `_extraProperties=tbaiUrl,tbaiIdtbai` internally because these columns have no
header tab fields. An encoding failure stops that render. The artifact SQL reads the optional
columns via `to_jsonb(i)` so installations without TicketBAI still work. The original JavaScript
builder in `useInvoicePdf.js` remains useful for parity fixtures. The server derives all fiscal fields from the authorized invoice.

Coverage includes `printableSources.vitest.js`, `documentPdf.template.vitest.jsx`,
`tools/app-shell/test/report-qr.test.js` and GO's `PrintableDataTest`.

### Why encoding options are derived, not passed

An earlier design threaded a `qrOptions` argument from each call site. Deriving them from the
header instead means `report-api.js`, `report-server` and any future path need no change at
all — one place decides, every output agrees. It also keeps the other seven printables' output
byte-identical, which their tests assert.

One trap worth knowing: **`QRCode.toDataURL` mutates the options object it receives** (it fills
in `color: {}` among others). `buildQrEncodeOptions` therefore returns a fresh object per call;
a shared module-level constant leaks that mutation into every later render.

## The registry — how print resolves a document without hooks

`windows/custom/shared/documentPdfRegistry.js` recognizes the four `COMMERCIAL_DOC_TYPES` and
the three movement specs. Despite their historical names, `hasClientPdf` checks membership
and `buildClientPdfBlob` requests a server-generated PDF. Commercial requests load the
organization's design settings first. The drawer and multi-print omit the optional exchange
rate. Order and quotation preview hooks request it when their currency data includes a rate.

To register a new document, align the spec name in the UI registry, `PRINTABLE_DOCUMENTS`,
Core's validated document list and the GO root entity's `MCP_CONFIG.pdf.print.document`.
Supply the matching Java builder and check the five app paths, the published manifest and
the Java worker. Keep button visibility and record authorization separate from registration.

## The commercial template's labels are one shared set

`buildPrintableManifest` resolves `COMMERCIAL_LABEL_KEYS` plus each commercial document's
overrides through `genericLabels`. The report server and published manifest use the same
sources. Edit `tools/app-shell/src/locales/{en_US,es_ES,es_AR}.json`. Files under
`src/locales/generated/` are generated by `vite-plugins/slice-labels.js`. Rebuild the frontend
and the report-server image after changing dictionaries.

The tax wording is deliberately generic. `labels.colTax` heads the column whose
cell prints `taxName` — the tax's **name**, not a rate — so it reads "Impuesto",
never "IVA%"; `labels.tax` / `labels.subtotal` read "Impuestos" /
"Subtotal (sin impuestos)" (`labels.tax` is now the fallback row of the breakdown, D33), matching the on-screen `DocumentTotalsPanel`
(D15). The header's currency row is `labels.currency` + `currencyCode` (D13/D14).

## Changing a printable

1. Check the five entry points above. Edit the trusted sources for the affected design,
   including the artifact if it is used. Leave generated outputs alone.
2. Keep changes to shared report helpers synchronized with Core. Verify the data fixtures,
   `printableSources.vitest.js` and the mirrored `report-qr.test.js` suites for QR changes.
3. Exercise the preview, Download, both email paths and the single and multi-record print
   flows with a fresh document. Reopen it to verify cache reuse. Change the selection during
   loading and during the email upload. Verify no old PDF or recipient appears and no email
   command follows an invalidated upload.
4. Check a refused record in a batch, a missing session or CSRF header and an unavailable
   renderer. Inspect request paths and field names without copying cookies or document data.
   Check that the browser never sends a renderer payload or contacts `/jsreport`.

### Local development and E2E

From the functional repository, supply `JSREPORT_USERNAME` and `JSREPORT_PASSWORD` to the
trusted local processes through the environment. Keep them out of the source tree, browser
bundle and `VITE_*` variables. With the matching GO module and a running Etendo backend,
the local Compose override exposes jsreport on loopback only.

```sh
export JSREPORT_URL="http://127.0.0.1:${JSREPORT_PORT:-5488}"
make report-build
make report-serve-detach
make dev
```

By default Vite loads the published `@etendo-ai/schema-forge-cli`. Before its release, use
`LOCAL_CORE=1 make dev` with a matching `../schema_forge_core` checkout (or `SCHEMA_FORGE_CORE`).
Use the same opt-in for local E2E when needed. The report-server image has its own assembly
step. `make report-server-verify` checks the image contents. Use `make report-stop` after local testing.

With an existing integration account and test backend, run the focused Playwright flows.
Paths are relative to `e2e/`. Targeted runs skip onboarding, so supply the test credentials
through `E2E_USER` and `E2E_PASSWORD` or reuse the onboarding fixture.

```sh
E2E_SUITE=integration \
E2E_FILES=tests/flows/sales/printable-download.integration.spec.js,tests/flows/purchases/printable-download-purchase.integration.spec.js,tests/flows/sales/printable-list-export.integration.spec.js \
make test-e2e-headless
```

`scripts/run-e2e-full.sh` checks the required CLI modules and validates the loopback renderer
with anonymous and authenticated requests. Missing prerequisites fail the printable run.
`e2e/tests/helpers/printable-helpers.js` checks the app endpoint, CSRF proof, submitted fields
and PDF response. The download tests inspect the file bytes. Separate Vitest coverage includes
`DocumentPrintDrawer.currentPdf.vitest.jsx` and `useRowEmailModal.printables.vitest.jsx` for
late responses, session changes and a row change during attachment upload.

### Release order

1. Publish a Core CLI build containing `jsreport-client`, `printable-request`,
   `report-printables` and `report-documents`. Verify the published package, then update the
   functional repository's root `package.json` and `package-lock.json` to the actual release.
   Repeat the checks with `LOCAL_CORE` unset. Local source verification cannot establish that
   the published dependency works.
2. Before switching clients, provision the authenticated private renderer, credentials, private
   connectivity, restricted ingress and outbound network policy. Deploy the matching GO module
   and the report server built with `scripts/assemble-report-server-context.sh`. Configure
   `JSREPORT_URL` as a private origin on trusted services. GO's manifest URL is independent.
3. Roll out the matching app and manifests. Validate the app, MCP and portal flows in QA,
   including denied access, renderer failure and cache reuse. After QA, permanently remove
   the legacy public `/jsreport` route at the infrastructure layer and verify it is unreachable.
   Keep the private service isolated during rollback as well.
