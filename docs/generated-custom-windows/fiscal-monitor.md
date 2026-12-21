# Fiscal Monitor

## Intent

Use this window to observe the real-time submission status of electronic invoices for an organization. It adapts to the active fiscal profile (SII, TBAI, SII+TBAI, or Verifactu) and surfaces the invoices that require attention — errors, rejections, and partial acceptances — with per-status counts (fetched from NEO Headless) shown as badges on each section's tabs and filter pills.

The window is read-only. It does not create or modify invoice records; it only displays the status reported by AEAT or Hacienda Foral after submission.

## Theme roles

The monitor cards, tabs, filters and contact/error dialogs consume the shared
semantic theme. Structural roles control surfaces and input chrome, while
submission outcomes use success, warning, information, neutral and destructive
roles. The developer debug panel remains outside this UI-theme scope.

The status pills (`.fm-pill`, ETP-6284) use the same status-label colours and size (12px, 24px tall) as the invoice list,
the preview and the SIF tab (`shared/FiscalStatusBadge.jsx`) for SII, TicketBAI and VERI\*FACTU:
light fill, tinted text and border, with pending statuses in yellow. Change both places together.
Their wording also matches the SIF tab (`sifDataTabs.status.*`), in the grid and in the CSV exports.

The SII and TicketBAI CSV exports write the invoice date as `DD/MM/YYYY`, like the grid, through
`csvDate()` (`fmtDateUtils.js`); TicketBAI used to export the `DD-MM-YYYY` date taken from the
invoice identifier (ETP-6598). A missing date exports as an empty cell.

An invoice in SII scope that was never sent has no stored `aeatsiiEstado`: the SII section shows it
(and exports it) as `PE`, like the invoice list. With no SII cutover date on file the scope is
unknown and the cell is a plain dash, never a coloured pill.

## What this window should allow

- Detect the active fiscal profile for the current organization and render only the relevant section(s).
- Show the count of each category as a badge on the section's own tabs / filter pills (there is no separate row of KPI cards, see "Counts (no KPI cards)").
- Show invoice rows per tab or filter pill, loaded 20 at a time as the user scrolls, with error codes and reasons in a dedicated column when present.
- Keep each section's selected tab / filter pill in page state (`onTabChange` / `onFilterChange`), so it survives switching between the SII and TicketBAI system tabs of the combined view.
- Show skeleton loading states while data is being fetched and clear error messages on failure.
- Provide a developer debug panel (activated via keystroke sequence) for testing all profiles and layouts with mock data.

## Profile-based rendering

`useFiscalMonitor` runs the same `detectProfile` logic as `useFiscalConfig` — reading the three config entities from NEO — then renders sections conditionally:

| Profile | Sections rendered |
|---------|-------------------|
| `sii` | SII section only |
| `sii-navarra` | SII section only |
| `sii+tbai` | One card with two system tabs, **SII** and **TicketBAI** (`fm-system-tabs`, each with its count); the selected tab renders its section in compact mode (`SiiMonitorSection compact noWrap` / `TbaiMonitorSection noWrap`) |
| `tbai` | TBAI section only |
| `verifactu` | Verifactu section only |
| `unconfigured` | Empty state with setup call-to-action |
| `conflict` | Conflict warning only |

The export button sits at the right end of the row that selects the list (tabs or filter pills).

## Data architecture

```
useFiscalMonitor(orgId, apiBaseUrl)
  ├── detectProfile()           ← fetches 3 config records in parallel
  ├── fetchSiiMonitorData()     ← 2 parallel fetchCount calls (emitidas, recibidas — current period only, ETP-6598)
  ├── fetchTbaiData()           ← 5 parallel calls (total + 4 per-estado criteria filters: Recibido, Rechazado, Error, Pendiente)
  └── fetchVerifactuMonitorData() ← 4 parallel fetchCount calls (1 per status entity)
        ↓
  computeKpis(profile, monitorData) → kpis object
        ↓
  FiscalMonitorPage: record-count badge, SII | TicketBAI system-tab counts
  SiiMonitorSection / TbaiMonitorSection / VerifactuMonitorSection
    (kpis prop → tab / pill count badges; rows loaded 20 at a time on scroll)
```

The `kpis` object only feeds counters (the page's record-count badge, the system-tab counts of
`sii+tbai` and the badges on each section's tabs/pills). It is no longer rendered as KPI cards:
`FiscalKpiCards.jsx` is still in the folder but no component imports it (see "Counts (no KPI
cards)").

Each section component fetches its own paginated rows independently, on tab/page/filter change.

### Paging and counting against NEO lists (ETP-6598)

The three sections and `useFiscalMonitor` read NEO list endpoints through `fmPaging.js`, which
encodes three facts of the NEO/Classic list contract the monitor used to get wrong:

| Fact | Consequence before ETP-6598 | How `fmPaging.js` handles it |
|---|---|---|
| `_startRow`/`_endRow` is an **inclusive** range: `0..20` returns 21 rows | each page repeated the last row of the previous one | `pageRange(page)` asks for `start..start+PAGE_SIZE`, i.e. one **peek row** past the page; `splitPage()` shows `PAGE_SIZE` rows and uses the extra one only as `hasMore`, so it is never shown twice |
| Without `_noCount=false` the backend does not count: `totalRows` is an estimate (`startRow + rows + 1` when the page came back full) | badges showed estimates, and "has more" was guessed from them | counts use `EXACT_COUNT_PARAMS` (`_startRow=0`, `_endRow=0`, `_noCount=false`): one row read at most, a real `COUNT(*)` in `totalRows` (`fetchCount()` for SII and VERI*FACTU, the TBAI total and `fetchCountByCriteria()` in `useFiscalMonitor.js`) |
| `_limit` is **not** a NEO parameter; a read without a range is silently capped at NEO's default `0..100` (101 rows) | the former `_limit: '1'` counts read 101 rows, and a CSV export of 109 invoices carried 101 | `fetchAllListRows()` reads every row in chunks of `FETCH_ALL_CHUNK` (500), de-duplicated by id, stopping on a short chunk or on a chunk that brings no new row. Every CSV export goes through it (`fetchCsvAndDownload()` in `FmPrimitives.jsx`), and so does the VERI*FACTU "Con problemas" tab |

Infinite scroll appends pages with `usePagedList()` / `mergePage()`: a later page is appended
without duplicate ids and **ends the list when it brings no new row** — Classic answers a
`_startRow` past the end with the rows from 0 (all already loaded), so the peek row alone would
keep the scroll sentinel firing forever.

`fetchSiiParentId()` (below) still sends `_limit: '10'`; NEO ignores it and returns up to its
default 101 `aeatsii_config` rows, which is harmless for that lookup (an organization has a
handful of config rows at most).

### SII parentId resolution — active-row preference (ETP-5229)

The SII section's 4 count entities (`issuedInvoices`, `receivedInvoices`, and their
`(previousPeriod)` siblings — see "SII section" below) are child tabs of the
`organizations` entity (backed by `aeatsii_config`) and require a `parentId` query
param to resolve their tab HQL correctly (current period filters by `monitordate`;
previous period uses `aeatsii_presii_invoice()`, both keyed off the org's SII
enrollment/config row).

`fetchSiiParentId()` in `useFiscalMonitor.js` resolves that `parentId` by querying
`sii-monitor/organizations`. **Bug (reported as "GO's SII monitor shows different
invoices than Classic — extra ones in the previous period, missing ones in the
current period"):** the function used to fetch only 1 row (`_limit: '1'`) and take
`resp.data?.[0]` unconditionally — with no check for whether that row is the
**active** `aeatsii_config` record. NEO reads with `NO_ACTIVE_FILTER=true` (see
`fetchConfigRecord` above and `useFiscalConfig.js`'s `fetchRecord`), so an org that
went through a "Change SIF" flow can carry an inactive trace row alongside the live
one; picking the wrong row meant `parentId` pointed at a stale/deactivated config
whose `monitordate` (and SII enrollment state) didn't match the org's real active
config — desyncing which invoices land in "current" vs. "previous" period relative
to what Classic's SII monitor shows for the same org.

**Fix:** `fetchSiiParentId()` now fetches `_limit: '10'` rows and does
`rows.find(isActiveRecord) ?? rows[0]` — the exact same active-row-preference
pattern already used by `fetchConfigRecord()` (same file) and by `fetchRecord()` in
`fiscal-config/useFiscalConfig.js`. `isActiveRecord` comes from the shared
`fiscal-config/fiscalConfig.utils.js`. The PK-extraction fallback chain
(`row.id` → `$ref` suffix → `row.configuracinSII`) is unchanged.

## SII section (`SiiMonitorSection`)

**Tabs:** Emitidas | Recibidas (with upload/download icon, each with its count badge). In the
standalone SII view they are tabs (`fm-tabs`); in the compact SII tab of the `sii+tbai` view the
same two options are filter pills (`fm-filter-pills`). These are the only selectors: there is
**no status filter** in the SII section — every status is listed, and the Status column tells
them apart.

**Period toggle:** REMOVED (ETP-5432). The "Periodo actual | Periodo anterior" segmented control
(standard mode) and the compact-mode period dropdown were both hidden (the 2 "· periodo
anterior" KPI cards went at the same time; the KPI cards themselves are no longer rendered at
all, see "Counts (no KPI cards)"). Root cause:
`AEATSII_PRESII_INVOICE` (`org.openbravo.module.sii`) doesn't implement a real rolling
previous-period window — it only encodes a **pre-SII-enrollment bootstrap check** — so the
"previous period" entities/KPIs showed duplicate/wrong data. This is **deferred, not fixed**: the
underlying 4-entity split below, the `period` React state, `resolveEntityKey`/`resolveTabState`,
and the `previousPeriod` fetch path in `SiiMonitorSection.jsx` are all still present in code
(deliberately kept, rather than ripped out, so those functions don't need touching) — `period`
just never leaves `'current'` in practice, since nothing in the UI can set it anymore. See the
ETP-5432 Jira comment for the full root-cause writeup before attempting a real fix here.

The tab × period combination maps to one of 4 NEO entities:

| Tab | Period | Entity |
|-----|--------|--------|
| Emitidas | Actual | `issuedInvoices` |
| Emitidas | Anterior | `issuedInvoices(previousPeriod)` |
| Recibidas | Actual | `receivedInvoices` |
| Recibidas | Anterior | `receivedInvoices(previousPeriod)` |

All entities live under spec `sii-monitor`. Rows are loaded 20 at a time (`PAGE_SIZE`) as the user scrolls (`ScrollSentinel`). Paging lives in `fmPaging.js`, shared by the SII, TBAI and Verifactu sections (NEO contract it follows: "Paging and counting against NEO lists" above): `pageRange()`/`splitPage()` read one peek row past the inclusive NEO range to know whether more rows exist, and `usePagedList()`/`mergePage()` append each page without duplicates and **end the list when a later page brings no new row** (Classic answers a `_startRow` past the end with the rows from 0, all already loaded, so the peek row alone would keep the sentinel firing forever — ETP-6598). CSV exports and the Verifactu problems tab read every row through `fetchAllListRows()`.

**Counts are current period only (ETP-6598).** `fetchSiiMonitorData()` counts `issuedInvoices` and
`receivedInvoices` only; the two `(previousPeriod)` entities are no longer counted. Since the period
toggle went away (ETP-5432) the list can only show the current period, so adding the previous
period's rows made the Emitidas / Recibidas badges, the `sii+tbai` SII system-tab count and the
page's record-count badge larger than the list the user could scroll. `kpis.sii` now carries
`issued` and `received` only (no `issuedPrevious` / `receivedPrevious`).

**Columns:** Date · Invoice number · Cliente/Proveedor · Type (`aeatsiiClaveTipo` / `aeatsiiClaveTipoFc`, shown through the `fiscalMonitor.sii.tipo.<code>` keys — `F1`, `F2`, `F4`, `R`, `F5`, `F6`, `LC`; an unknown code is shown raw) · Total · Status pill · Error reason · CSV AEAT

The Cliente/Proveedor column renders `businessPartnerIdentifier ?? businessPartner` — the Etendo FK identifier field when present, falling back to the raw FK id.

**Error reason** is a dedicated table column (header `fiscalMonitor.col.errorReason`), positioned right after Status — the same structural pattern `VerifactuMonitorSection` uses for its own "Error reason" column (see below). It renders `[errorCode] errorMessage` in red when present, or a dash (`—`) when the row has no error — always visible, never conditional on row status. This replaces the pre-ETP-4784-fix behavior where the reason was inline text painted below the status pill inside the Status cell.

#### Header-empty fallback to `*SiiData.motivo` (ETP-4784 correction #2)

`C_Invoice.EM_Aeatsii_Error_Msg` (the `aeatsiiErrorMsg` header field) can be **empty for an "Error" (EE) invoice** even though the related sub-tab data does carry the real reason. Each subtab already fetches its `*SiiData` sibling entity in parallel (`issuedInvoicesSiiData`, `receivedInvoicesSiiData`, `issuedInvoices(previousPeriod)SiiData`, `receivedInvoices(previousPeriod)SiiData` — used to resolve the CSV AEAT column's `cdigoCSV`); `fetchSubtab()` now also builds an invoice → `motivo` lookup from that same response via `pickMostRecentMotivo()` (`fiscalMonitor.utils.js`).

Resolution order for the "Motivo error" column, per row:
1. `row.aeatsiiErrorMsg` (header) if non-empty — used as-is, `*SiiData.motivo` is ignored.
2. Otherwise, the **most recent** `motivo` from `*SiiData` for that invoice (an invoice can have 2+ rows across resends). Recency is `fechaltimaModificacinSII` (`Fecha_Ultima_Modif_Sii`), falling back to the generic `updated`/`created` audit columns when that field is blank — all three are lexically-sortable strings, so this is a plain string comparison, never a `Date` parse.
3. Otherwise, a dash (`—`), same as before.

The error **code** (`aeatsiiErrorCode`) still comes only from the header — `*SiiData` has no equivalent code field.

TBAI does **not** need this fallback: its error reason already comes exclusively from the `resultadoValidación` join (see below), never from a header field that can be silently empty.

### Earliest-cutover-date gate on SII's counts/list/export (ETP-5432, item #9)

**Bug:** SII was the one system of the three (SII/TBAI/Verifactu) that had **no earliest-cutover
gate at all** on its monitor counts, list, or CSV export — TBAI got this gate under ETP-5229 item
#13 and Verifactu under item #17 (both documented above), but the SII section was never revisited,
so its 4 count entities and `SiiMonitorSection`'s list/export could surface an org's leftover/test
invoices that predate its real SII enrollment.

**Fix:** SII now reuses the exact same `earliestCutoverDate()`/`buildCutoverCriteria()` mechanism
as TBAI and Verifactu, gated on the org's earliest-ever `aeatsii_config` cutover date (across ALL
rows, active or deactivated):
- `useFiscalMonitor.js`'s `load()` now fetches SII config rows via `fetchAllConfigRowsSafe()`
  (previously a since-removed single-active-row `fetchConfigRecord()` helper — all three systems
  now fetch ALL config rows the same way), deriving `earliestSiiCutoverDate =
  earliestCutoverDate(siiCfgRows, 'sii')`, exposed in the hook's state alongside
  `earliestTbaiCutoverDate`/`earliestVerifactuCutoverDate`.
- Unlike TBAI (which needed a projected HQL alias) and Verifactu (which needed a brand-new
  `AD_Column`), SII's own 4 entities already declare a real, contract-backed `invoiceDate` field
  (AD column `DateInvoiced`) — confirmed against `artifacts/sii-monitor/contract.json` for
  `issuedInvoices`/`receivedInvoices` and both `(previousPeriod)` siblings. A new
  `SII_DATE_FIELD = 'invoiceDate'` constant is exported from `useFiscalMonitor.js` (alongside
  `VF_DATE_FIELD`) — no backend/decisions.json change was needed.
- `fetchSiiMonitorData(apiFetch, orgId, cutoverDate)` gained a 3rd parameter and merges
  `buildCutoverCriteria(cutoverDate, SII_DATE_FIELD)` into all 4 of its count queries.
- `FiscalMonitorPage.jsx` threads `earliestSiiCutoverDate` down as a new `earliestCutoverDate` prop
  on `SiiMonitorSection` (both the standalone-SII and the combined SII+TBAI render sites).
  `SiiMonitorSection`'s own `fetchSubtab()` and `handleExport()` apply the same
  `buildCutoverCriteria()` call, so the on-screen list, its pill counts, and the exported CSV all
  agree — mirroring TBAI's/Verifactu's own prop wiring exactly.
- **ETP-6598 — each direction is gated on its own date.** The cutover is compared against the same
  reference date as `getSiiReferenceDate()` (`shared/fiscalTargets.js`): **issued** invoices by
  invoice date (`SII_DATE_FIELD = 'invoiceDate'`), **received** invoices by accounting date
  (`SII_RECEIVED_DATE_FIELD = 'accountingDate'`, AD column `DateAcct`, declared on
  `receivedInvoices` in `artifacts/sii-monitor/contract.json`). This applies to the received count
  in `fetchSiiMonitorData()` and to `SiiMonitorSection`'s list and CSV export (`siiDateFieldFor()`),
  so the monitor agrees with the purchase-invoice list badge and the SIF tab.

#### CSV export replicates the same fallback (ETP-4784 correction #3)

`handleExport()`/`fetchCsvAndDownload()` re-fetches the invoice list independently of the
on-screen state — it needs the **full** dataset for the active tab/period, not just the pages
already paginated into `rows`/`motivoMap`, so it cannot simply reuse the on-screen `motivoMap`.
Reusing it would silently export an empty Error cell for any invoice not yet scrolled into view.

Instead, `handleExport()` performs the same second fetch `fetchSubtab()` does: it queries the
tab's `*SiiData` sibling entity (`SUBTAB_SII_DATA_ENTITIES[entityKey]`, scoped by `organization`,
`_startRow`/`_endRow` covering the full range) and rebuilds a dedicated `exportMotivoMap` via the
same `pickMostRecentMotivo()` helper. The CSV column builder — `buildSiiExportCols(motivoMap)`
(replaces the old static `SII_EXPORT_COLS` array) — applies the identical resolution order as the
on-screen column: `row.aeatsiiErrorMsg || motivoMap[row.id] || ''`. If the SiiData re-fetch fails,
export proceeds with the header-only Error column rather than failing the whole export.

**Tab state:** `changeTab` reports the combined key (`'issued'` / `'received'`, or `'issued-previous'` / `'received-previous'` for the unreachable previous period) through `onTabChange` to `FiscalMonitorPage`, which stores it as `siiInitialTab` and passes it back as `initialTab`; `resolveTabState` turns it into the tab and period again. That keeps the chosen tab when the `sii+tbai` view switches to TicketBAI and back (the section unmounts in between).

#### Fallback gated by the invoice's CURRENT status (ETP-4784 correction #4)

**Bug:** `*SiiData` (`aeatsii_facturas`) keeps a full **history** of send attempts for an invoice, not just the latest one. The correction #2/#3 fallback (`row.aeatsiiErrorMsg || motivoMap[row.id]`) applied unconditionally whenever the header field was empty — so a purchase invoice that failed at some point (e.g. "La factura de compra debe contener información en el campo Referencia del proveedor."), was later corrected, and is now `CO` (Aceptado), kept showing that stale historical motivo forever, because the `*SiiData` row(s) for that invoice still carry it and the header field is typically empty for accepted invoices too.

**Fix — two layers:**
1. **Primary gate (both `SiiTableContent` and `buildSiiExportCols`):** the header message AND the `motivoMap` fallback are now only consulted when `isErrorStatus(row.aeatsiiEstado)` is true for the invoice's **current** status (`IN`/`EE`/`AE`). A `CO`/`PE`/`AN`/`BA`/`NR` invoice always renders/exports a dash, regardless of what its `*SiiData` history contains. `isErrorStatus` is the same shared predicate from `FmPrimitives.jsx` already used for the status pill's click behavior — no new status set was introduced.
2. **Defense-in-depth (`pickMostRecentMotivo()` in `fiscalMonitor.utils.js`):** each `*SiiData` row also carries its own `estadoRegistro` (the outcome of *that* specific send attempt — same enum as the header: `CO`/`AE`/`IN`/`PE`/`EE`/`AN`/`BA`/`NR`). A row whose own `estadoRegistro` is not an error status is now skipped as a `motivo` source. This guards the case where AEAT/Etendo Go reuses a single `aeatsii_facturas` row across resends — flipping `estadoRegistro` back to `CO` on success while leaving the stale `motivo` text from the previous failed attempt untouched in that same row. Rows that omit `estadoRegistro` (older payload shapes) are treated as unknown and still considered, for backward compatibility.

**Why both layers:** the header-status gate (#1) is the primary, sufficient fix for the reported case — it makes the column correct regardless of how `*SiiData` structures its history. Layer #2 is an additional safety net at the data-shaping level: without it, `pickMostRecentMotivo()` could still hand a currently-erroring invoice the wrong motivo if its most-recent-by-timestamp `*SiiData` row happens to be a stale/reused successful row sitting ahead of an older still-relevant error row. Neither layer alone was judged sufficient in isolation — #1 protects the UI meaning ("don't show a motivo for a non-error invoice"), #2 protects the map's data quality ("don't let a non-error row's text into the map at all").

Real-world repro (used for the regression tests): purchase invoice 10000009, Facturas recibidas, `*SiiData` motivo history mentioning "Referencia del proveedor", current status Aceptado (`CO`) — verified to render/export a dash, not the historical motivo.

This same invoice was re-checked manually against the running app (`localhost:3100`, real org data, no mocks) after correction #4 landed: the "Motivo error" column and the CSV export both showed a dash for invoice 10000009 instead of the stale "Referencia del proveedor" text. Corrections #1–#3 (dedicated column layout, header-empty fallback, CSV export parity) were verified the same way in the same manual pass. This manual confirmation is in addition to, not a replacement for, the automated tests listed under "Automated evidence" below.

## TBAI section (`TbaiMonitorSection`)

**Filter pills:** Todas | Enviadas | Rechazadas (`fiscalMonitor.tbai.tab.all`, `fiscalMonitor.tbai.pill.sent`, `fiscalMonitor.tbai.pill.rejected`), each with its count badge. "Todas" is shown only in the standalone TBAI view (not inside the `sii+tbai` card, `noWrap`).

| Pill | Status criteria (`estado`) | Count badge |
|------|----------------------------|-------------|
| Todas | none | `kpis.tbai.total` |
| Enviadas | `operator: equals`, `Recibido` | `kpis.tbai.received` |
| Rechazadas | `operator: inSet`, `['Rechazado', 'Error']` | `kpis.tbai.rejected + kpis.tbai.error` |

Status is server-filtered via a `criteria` JSON parameter on the NEO request, merged with the cutover criteria (see below). There is no "Pendientes" pill: pending rows (`Pendiente`) appear under "Todas" only.

Entity: `sincronización` under spec `tbai-facturas-enviadas`.

**Columns:** Date · Invoice number · Direction (see "Direction column") · Description · Signature (check icon when `estado === 'Recibido'`) · Status pill · Error reason

The Invoice number column renders `invoiceIdentifier ?? invoice` — the Etendo FK identifier field when present, falling back to the raw FK id.

The "Rechazadas" pill count aggregates both the `rechazado` and the `error` counts.

### Error reason (ETP-4784)

`TbaiMonitorSection` renders error reasons in a **dedicated "Error reason" table column**
(header `fiscalMonitor.col.errorReason`, last column, right after Status) — the same
structural pattern `VerifactuMonitorSection` uses for its own "Error reason" column: a
real `<th>`/`<td>` pair, always visible (present even when there are 0 rows or the row
has no error, showing a dash `—`), not text painted conditionally below the status pill.
An earlier version of this fix (and `SiiMonitorSection`, before the same correction) used
inline text under the pill instead — see "Same layout for all three monitors" below for
why that was wrong. There's no per-invoice error field on `sincronización` itself; the
reason comes from a separate entity:

- **Entity:** `resultadoValidación` (table `Tbai_Valcode`), same spec `tbai-facturas-enviadas`.
- **Fields:** `codigo` + `descripcion`.
- **Join key:** `resultadoValidación.tbaiSyncinvoiceID` → `sincronización` row `id`
  (both are `Tbai_Syncinvoice_ID`). A `sincronización` row can have **0..N** validation
  results — all are joined into the single cell with ` | ` when more than one applies.

`useFiscalMonitor.js` fetches the full `resultadoValidación` set for the org (up to
9999 rows, `_startRow`/`_endRow`, mirroring the `csvMap` pattern in `SiiMonitorSection`)
in parallel with the existing TBAI count fetches, and exposes it as
`tbaiValidationResults` in the hook's return value. `FiscalMonitorPage` threads it down
to `TbaiMonitorSection` as the `validationResults` prop (both the standalone `tbai` and
the `sii+tbai` combined render sites). `TbaiMonitorSection` builds a
`tbaiSyncinvoiceID → [{codigo, descripcion}]` map with `buildValidationMap` (memoized
via `useMemo`) and looks up `validationMap[row.id]` to render the column cell (empty
lookup renders the dash — in practice this is populated only for `Rechazado`/`Error`
rows, since only those ever get a validation result). The CSV export
(`buildTbaiExportCols(validationMap)`) joins the same map into an "Error Reason" column,
`[codigo] descripcion` entries joined with ` | ` — unchanged by this layout fix, since the
export was already column-shaped.

No `decisions.json` or contract changes were needed — `resultadoValidación` was already
published in NEO (`ETGO_SF_ENTITY.isget=Y`, GET-only, no `java_qualifier`).

### Same layout for all three monitors (ETP-4784 follow-up)

The first pass at this ticket gave `TbaiMonitorSection` the same inline-text-under-the-pill
pattern that `SiiMonitorSection` already used, reasoning that "SII already shows the data,
so matching SII is enough." Comparing screenshots against `VerifactuMonitorSection` in the
real app showed that judgment was wrong: Verifactu has always rendered its "Motivo error"
as a **dedicated table column** with its own header, visible even for error-free rows
(empty-dash cell) — not conditional text bolted under the status pill. The ticket
("de la misma forma que ya se hace para Verifactu") meant the column layout specifically,
not just "the data is present somewhere in the row." Both `SiiMonitorSection` and
`TbaiMonitorSection` were refactored in the same change to use the column layout, matching
Verifactu's header label, empty-cell style (`—`, `var(--fm-fg-3)` when empty,
`var(--fm-danger-fg)` when populated, `fontSize: 12`, `maxWidth: 280`) and colSpan
bookkeeping on the empty-state row.

**Remaining structural differences vs. Verifactu (not fixed, noted for future reference):**
column *position* is not identical across all three — Verifactu's Error reason is the very
last column; SII's sits between Status and CSV AEAT (CSV stays last, matching its
pre-existing position); TBAI's is the last column. These positions were chosen to keep
Status → Error reason adjacent (mirroring Verifactu's adjacency) without reordering
pre-existing columns (CSV AEAT) that other code/tests may depend on being last. If a
future design pass wants byte-for-byte identical column order across all three monitors,
that's a separate follow-up, not implied by this ticket's "same visual pattern" ask.

Debug/mock mode: `MOCK_TBAI_VALIDATION_RESULTS` in `fiscalMonitorMockData.js` provides
matching mock reasons for `MOCK_TBAI_ROWS` (`t4`, `t6`, `t8` — `t8` carries two reasons
to exercise the 0..N render path). `FiscalMonitorPage`'s `useDebugState` swaps in this
mock array when the debug panel's mock-data toggle is on.

**Coverage of the ticket's three error states:** `Rechazada` and `No enviada` (failed
send) both map to TBAI's `Rechazado`/`Error` statuses, covered above. `Parcialmente
aceptada` has no TBAI equivalent — it is a VERI\*FACTU-only concept, already covered by
`VerifactuMonitorSection`'s "Error reason" column. SII already showed its own error
reason (`aeatsiiErrorCode`/`aeatsiiErrorMsg`) for all three of its own error states
(`IN` Rechazada, `EE` No enviada, `AE` Parcialmente aceptada) before this change — no
gap found there.

### Earliest-cutover-date gate on TBAI's counts/list/export (ETP-5229, item #13)

**Bug:** unlike the SII section (whose 4 count entities are child tabs of an `organizations`
parent and inherently config-scoped — see "SII parentId resolution" above), TBAI's monitor
queries (`fetchTbaiData()`'s 5 count calls, `TbaiMonitorSection`'s paginated list, and its CSV
export) were flat, `organization`-scoped queries with **no date/config filtering at all**.
This under- and over-inclusion risk is the opposite shape of the SII bug: because there was no
lower bound whatsoever, any leftover/test TBAI_SyncInvoice rows that predate the org's actual
TBAI enrollment would count as monitor "noise" indistinguishably from real activity — and a
naive fix that instead scoped the query to only the **currently active** TBAI config's own
cutover date would have wrongly excluded invoices genuinely sent under an **old, since-replaced**
config (an org that went through "Change SIF" and got a new, later-dated config row).

**Investigation finding:** TBAI (and Verifactu) do not have SII's two-period ("current" vs.
"previous") HQL split — their counts/lists are single flat filters. SII's parentId/active-config
fix (already shipped) does not need to be replicated wholesale here; the correct fix for TBAI is
narrower: apply a **lower bound only**, using the **earliest-ever** cutover date across ALL of the
org's TBAI config rows (active or deactivated) — exactly the same `earliestCutoverDate()` /
"all rows, not just active" mechanism ETP-5229 item #16 already built for the per-invoice fiscal
status badge (see [`sales-invoice.md` — "Second correction — 'no date gate at all' was itself
wrong (ETP-5229, item #16)"](sales-invoice.md#second-correction--no-date-gate-at-all-was-itself-wrong-etp-5229-item-16)).
This never excludes an invoice sent under a deactivated config (its own send date is still ≥ the
org's earliest-ever cutover), while it does exclude anything predating the org's TBAI history
altogether.

**Fix:**
- `fetchAllRows(apiFetch, specName, entityName, orgId)` and `earliestCutoverDate(rows, system)`,
  previously private to `fiscal-config/useFiscalConfig.js`, are now **exported** from that module
  so `useFiscalMonitor.js` reuses them instead of building a parallel mechanism.
- In `useFiscalMonitor.js`'s `load()`, the TBAI config fetch changed from `fetchConfigRecord()`
  (only the active/first row, used purely for profile detection) to
  `fetchAllConfigRowsSafe()` (all rows, active + inactive "Change SIF" trace rows — 404 still
  resolves to `[]`). The active record is still derived the same way
  (`rows.find(isActiveRecord) ?? rows[0]`) for profile detection; additionally,
  `earliestTbaiCutoverDate = earliestCutoverDate(tbaiCfgRows, 'tbai')` is computed from the same
  fetch (no extra round trip) and exposed in the hook's returned state.
- `fetchTbaiData(apiFetch, orgId, cutoverDate)` gained a 3rd parameter. A new
  `buildCutoverCriteria(cutoverDate)` helper (also exported, for reuse by
  `TbaiMonitorSection.jsx`) returns `[]` when `cutoverDate` is falsy (no config history at all —
  request shape is byte-for-byte unchanged from before this fix, so the common case has zero
  behavioral difference) or `[{ fieldName: 'invoiceDate', operator: 'greaterOrEqual', value:
  cutoverDate.slice(0, 10) }]` otherwise. `invoiceDate` is the same joined field
  `TbaiMonitorSection.jsx` already reads off each row (`row.invoiceDate` — present in the API
  response despite not being a raw AD column on `TBAI_SyncInvoice`, i.e. an already-projected,
  therefore already-filterable, HQL alias) — no new backend field was introduced.
- All 5 of `fetchTbaiData`'s count queries (total, Recibido, Rechazado, Error, Pendiente) now
  merge this cutover criteria in. `TbaiMonitorSection` takes a new `earliestCutoverDate` prop
  (threaded from `FiscalMonitorPage` ← `useFiscalMonitor`'s `earliestTbaiCutoverDate`, on both
  the standalone-TBAI and the combined SII+TBAI render sites) and applies the same
  `buildCutoverCriteria()` to its own paginated list fetch and CSV export, so the on-screen list,
  its pill counts, and the exported file always agree.

**Verifactu — gap closed (ETP-5229, item #17).** At the time item #13 shipped, Verifactu's
monitor entities (`facturasAceptadas`/`facturasParcialmenteAceptadas`/`facturasRechazadas`/
`facturasInválidas`, all backed by the `etvfac_inv_sent_status_v` view, defined in the **sibling**
`com.etendoerp.verifactu` repo, not `com.etendoerp.go`) projected **no date column at all** —
confirmed against both `artifacts/monitor-verifactu/schema-raw.json` (no date field in any of the
four entities' raw AD field lists) and every row `VerifactuMonitorSection.jsx` read
(`invoice$documentNo`/`invoice$_identifier`, never an `invoiceDate`-shaped property, unlike TBAI).
There was no client-filterable field to gate on without an AD/HQL change to the classic Verifactu
module.

Item #17 made that change: `ETVFAC_INV_SENT_STATUS_V.xml` (`src-db/database/model/views/` in
`com.etendoerp.verifactu`) now projects `ci.dateinvoiced AS invoice_date` — sourced from the same
`c_invoice ci` join the view already used for `em_etvfac_hash`/`em_etvfac_invoice_status`/etc. — and
a new `Invoice_Date` `AD_Column` is registered on the view's `AD_Table` (mirroring the sibling
`Created` column's registration pattern: `AD_Reference_ID` 15/Date instead of 16/DateTime,
`FIELDLENGTH` 10, `AD_Element_ID` 267 — the same element `C_Invoice.DateInvoiced` uses). Schema
Forge's extraction derives each entity's field `apiKey` by camelCasing the `AD_Column.NAME` (not
the raw `COLUMNNAME`) — confirmed against sibling columns, e.g. `Legal_Entity_Nif` → NAME
"Issuer tax ID" → apiKey `issuerTaxID` — so `NAME="Invoice Date"` yields apiKey **`invoiceDate`**,
matching TBAI's field name for the exact same concept.

With the field available, `useFiscalMonitor.js` now applies the identical mechanism used for TBAI:
`useFiscalMonitor()`'s `load()` fetches ALL Verifactu config rows (`fetchAllConfigRowsSafe`,
previously it fetched only the active/first row via `fetchConfigRecord`) to compute
`earliestVerifactuCutoverDate = earliestCutoverDate(vfCfgRows, 'verifactu')`, exposed in the hook's
state. `buildCutoverCriteria(cutoverDate, fieldName)` gained a second, optional `fieldName`
parameter (defaults to TBAI's field, so existing TBAI call sites are unchanged) — Verifactu calls
it with the new `VF_DATE_FIELD = 'invoiceDate'` constant. `fetchVerifactuMonitorData()` gained a
3rd `cutoverDate` parameter and merges the resulting criteria into its 4 count queries the same way
`fetchTbaiData()` does. `VerifactuMonitorSection.jsx` takes a new `earliestCutoverDate` prop
(threaded from `FiscalMonitorPage` ← `earliestVerifactuCutoverDate`) and applies the same criteria
to both its `fetchCorrect`/`fetchProblems` list queries and its CSV export, so the on-screen list,
pill counts, and exported file agree — mirroring TBAI's `earliestCutoverDate` prop wiring exactly.

**Requires `update.database` in `com.etendoerp.verifactu`** to recreate the view and sync the new
`AD_Column` before the field exists live, plus a Schema Forge re-extract
(`make regen ONLY=monitor-verifactu`) to pick up `invoiceDate` in `artifacts/monitor-verifactu/
contract.json` — neither has been run as of this writing; the frontend code above is written
defensively (falls back to the pre-#17, no-filter behavior whenever `earliestVerifactuCutoverDate`
is `null`, e.g. before the schema is regenerated) but will not actually filter until both steps
complete.

### Direction column — sales vs. purchase (ETP-5229, item #14)

**Bug:** `sincronización` (TBAI_SyncInvoice) rows link to `C_Invoice` via the `invoice` FK with
no `issotrx` filter, so the TBAI monitor table mixed sales and purchase invoices with **no visual
distinction**. Sales and purchase invoices have independent `documentno` sequences, so they can
(and did, causing real confusion) share the exact same displayed number while being two entirely
different documents.

**Fix (original, ETP-5229 #14):** a new `isSalesRow(row)` helper in `TbaiMonitorSection.jsx` read
`row.issotrx ?? row['invoice$issotrx']` (`true`/`'Y'`/`'y'` → sales) — the same "NEO already
projects a companion field for the `invoice` FK beyond the curated contract" pattern already
relied on for `row.invoiceDate`/`row['invoice$_identifier']`/`row['invoice$description']`. A new
**Direction** column (`fiscalMonitor.col.direction` header) was inserted between Invoice number
and Description, rendering an `fm-pill` badge — `info` variant + `fiscalMonitor.direction.sales`
("Issued"/"Emitida") for sales rows, `neutral` variant + `fiscalMonitor.direction.purchase`
("Received"/"Recibida") for purchase rows — reusing the SAME "Issued"/"Received" terminology the
SII section's tabs already use (`fiscalMonitor.sii.tab.issued`/`.received`), rather than inventing
new vocabulary. Empty-state `colSpan` bumped from 7 to 8 to account for the new column.
`buildTbaiExportCols()` gained a matching "Direction" CSV column ("Sales"/"Purchase").

**Follow-up fix — the original assumption was wrong (ETP-5432 #6/#7).** `IsSOTrx` is one of the
rare Openbravo columns whose DAL property name does NOT follow the generic `IsXxx` → `xxx`
convention: it maps to `salesTransaction`
(`org.openbravo.model.common.invoice.Invoice.PROPERTY_SALESTRANSACTION`), not `issotrx`. So the
original fix's `row.issotrx ?? row['invoice$issotrx']` was never actually populated by NEO's
generic "companion field" projection — `isSalesRow` silently fell through to `false` ("not sales")
whenever it was checked, which is exactly the "sales row treated as purchase" symptom reported in
ETP-5432 #6 (wrong click-through target) and #7 (wrong Direction badge).

`isSalesRow` now checks `row.salesTransaction ?? row['invoice$salesTransaction']` FIRST — requested
explicitly via a new `TBAI_EXTRA_PROPERTIES = 'invoice.salesTransaction'` constant, passed as
`_extraProperties` on both the list fetch (`fetchTbaiList`) and the CSV export — with the
historical `issotrx`/`invoice$issotrx` names kept only as a fallback for any row shape that might
already carry them. This surfaced a **general, previously-undocumented backend bug**, fixed
cross-repo in `com.etendoerp.go` (not TBAI-specific — see `NeoFieldFilter`'s own docs in that
repo): `NeoFieldFilter#filterGetResponse` silently stripped ANY `_extraProperties`-requested field
whose response key didn't already match `ETGO_SF_FIELD` config or a recognized `_`/`$`-prefixed
metadata key — a joined companion key like `invoice$salesTransaction` starts with the FK property
name instead, so it fell through the allowlist and was deleted before ever reaching the client,
indistinguishable from a client typo (no error, the value was just always absent). This affected
**any window** requesting a non-configured field via `_extraProperties` under a filtered entity,
not just TBAI's monitor.

**Follow-up 2 — badge color (ETP-5432).** The purchase/"Recibida" badge changed from the `neutral`
`fm-pill` variant to `warn` (the shared warm/amber role, `--fm-warning-bg`/`-fg`, themed off
`--status-warning-bg`/`-fg` — the same token already used elsewhere, e.g. AssetsSidebar's
`text-status-warning-foreground`), so "Recibida" reads as a distinct, warm-toned direction instead
of blending into disabled/inactive-looking chrome. The sales/"Emitida" `info` variant is unchanged.
No new CSS was added — this reuses the design system's existing `warn` role.

As a related correctness fix (same root confusion), the two places `TbaiMonitorSection` opens an
invoice preview with a hardcoded `'sales-invoice'` spec hint — the pending-status pill's click
handler (`resolveStatusPillClick`) and the invoice-number link (`NumFactura`'s `onOpen`) — now
pass `isSalesRow(row) ? 'sales-invoice' : 'purchase-invoice'` instead, so clicking a purchase
invoice's row opens the correct preview spec rather than always trying `sales-invoice` first.

## Verifactu section (`VerifactuMonitorSection`)

**Filter pills:** Correctas | Con problemas (`fiscalMonitor.verifactu.pill.correct` / `.problems`, `data-testid="fm-tabs"`), each with its count badge. The four status entities under spec `monitor-verifactu` are grouped into the two pills:

| Pill | Entities read | Loading | Count badge |
|------|---------------|---------|-------------|
| Correctas (`correct`, default) | `facturasAceptadas` | `fetchCorrect`: 20 rows at a time as the user scrolls | `kpis.verifactu.accepted` |
| Con problemas (`problems`) | `facturasParcialmenteAceptadas` + `facturasRechazadas` + `facturasInválidas` | `fetchProblems`: the three in parallel, merged into one list, loaded at once | `partiallyAccepted + rejected + invalid` |

Each row's own `verifactuSendingStatus` (mapped by `mapVfStatus`) drives its Status pill, so the "Con problemas" list still tells partially accepted (`AE`), rejected (`ER`) and invalid (`IN`) rows apart.

**Columns:** selection checkbox · Invoice number · Operation type (`fiscalMonitor.col.operationType`, `typeOperation$_identifier`) · CSV AEAT · Status pill · Error reason (`[codeError] errorReason`). There is no issuer NIF column.

### Error resolution (`VfSolveErrorModal`)

Clicking the resolve button on a selected `IN` (Inválida) or `AE` (Parcialmente aceptada) row opens
`VfSolveErrorModal.jsx`, which resolves those two Verifactu error states through **two different backend
paths** (`ER` rows open the same modal in an informational-only mode, see below) — each depends on the underlying AD_Column type:

| Row status | Frontend call | Underlying column | Backend handler | Sets |
|---|---|---|---|---|
| `IN` (Inválida) | `POST .../facturasInválidas/{id}/action/Correct_Invoice` | Button (AD_Reference `28`), linked to OBUIAPP process `com.etendoerp.verifactu.process.CorrectedInvoice` | `CorrectInvoiceHandler` (`correct-invoice-handler`) | `em_etvfac_corrected_inv = 'Y'` |
| `AE` (Parcialmente aceptada) | `PUT .../facturasParcialmenteAceptadas/{id}` body `{isSubsanation:true}` | Plain YesNo checkbox | `MarkSubsanationHandler` (`mark-subsanation-handler`) | `em_etvfac_issubsanation = 'Y'` |

Both entities are backed by the **view** `etvfac_inv_sent_status_v` (`ISVIEW=Y`), so a default-CRUD PUT
against them returns `200` but silently writes nothing — this is why both actions need a dedicated
`NeoHandler` wired via `ETGO_SF_ENTITY.JAVA_QUALIFIER`, instead of relying on NEO's generic CRUD/action
bridge. `Correct_Invoice` additionally requires a **dedicated** handler (not the generic
`NeoButtonActionHelper` OBUIAPP bridge) because the generic path enforces an `OBUIAPP_Process_Access`
grant that was never configured for this process — `CorrectInvoiceHandler` bypasses that check the same
way `SiiSendHandler`/`TbaiXmlgeneratorHandler` do for their own legacy buttons.

**Gotcha (do not repeat):** the `JAVA_QUALIFIER` on `ETGO_SF_ENTITY` is a database value, not just an
XML sourcedata value. Hand-editing `ETGO_SF_ENTITY.xml` and running `./gradlew export.database` does
**nothing** for this — `export.database` reads DB → XML, not the other way around. To wire a new entity
handler you MUST: (1) declare `entities.<name>.javaQualifier` in `artifacts/monitor-verifactu/decisions.json`,
(2) run `node cli/src/resolve-curated.js --window monitor-verifactu --write` to refresh `contract.json`,
(3) run `node cli/src/push-to-neo.js monitor-verifactu` to write it to the live DB, then (4) run
`./gradlew export.database` in Etendo root to sync the XML sourcedata back to match.

#### Rejected invoices (`ER`) are never resent (ETP-6598)

A VERI*FACTU invoice rejected by AEAT (`ER`) was not registered and is **never resent**: the user
corrects it by issuing a corrective invoice (factura rectificativa) from the invoice itself. The
backend already refuses to resend it; the UI matches that:

- The **Resolver Error** button is enabled for a selection whose rows all share one error status —
  `IN`, `AE` **or `ER`** (`getSelectedErrorType` in `VerifactuMonitorSection.jsx`). Only a mix of
  statuses disables it, with the tooltip `vfSolveError.mixedTypes` ("same error type").
- For `IN` rows the description (`vfSolveError.invalid.description`) now says what really
  happens: the user fixes the indicated error and presses the button, and **the same invoice** is
  marked as corrected (`Correct_Invoice`, `em_etvfac_corrected_inv = 'Y'`) and resubmitted
  automatically to VERI*FACTU. The previous text promised that "a corrected invoice will be
  generated", which is the rectificativa flow of `ER`, not what `Correct_Invoice` does.
- For `ER` rows `VfSolveErrorModal` is **informational only**: title `vfSolveError.rejected.title`
  (single) or `vfSolveError.rejected.titleMulti` (several), the description
  `vfSolveError.rejected.description` pointing to the corrective invoice, no action button — only
  Close. There is no backend call for `ER`.

## CSV exports are translated (ETP-6598)

Each section's export button writes a CSV whose headers and values read like the grid, in the UI
language — the file used to carry hardcoded English headers (`Date`, `Invoice No.`, `Status`, …)
and raw status codes (`CO`, `Recibido`, `accepted`).

| Section | Column builder | Headers |
|---|---|---|
| SII | `buildSiiExportCols(motivoMap, ui, partyLabelKey)` | `fiscalMonitor.col.date`, `.invoiceNumber`, the tab's party key (`fiscalMonitor.sii.party.cliente` on Emitidas, `.proveedor` on Recibidas), `.type`, `.total`, `currency`, `.status`, `.csv`, `.errorCode`, `.errorReason` |
| TBAI | `buildTbaiExportCols(validationMap, ui)` | `fiscalMonitor.col.date`, `.invoiceNumber`, `.direction`, `.description`, `.signature`, `.status`, `.errorReason` |
| VERI*FACTU | `buildVfExportCols(ui)` — one definition for both pills (Correctas: server fetch; Con problemas: the loaded rows) | `fiscalMonitor.col.invoiceNumber`, `.operationType`, `.csv`, `.status`, `.errorCode`, `.errorReason` |

Values:

- **Status** goes through `statusLabel(ui, code)` (`FmPrimitives.jsx`), the same function
  `StatusPill` renders with, so the file carries exactly the text of the pill (VERI*FACTU first
  maps the raw code with `mapVfStatus`). An unknown code is written as-is.
- **SII type** uses the `fiscalMonitor.sii.tipo.<code>` keys, like the grid column.
- **TBAI direction** uses `fiscalMonitor.direction.sales` / `.purchase`, and **signature** the
  generic `yes` / `no` labels.
- Every cell still goes through the CSV neutralization of `buildCsvAndDownload` (ETP-5032), and
  every export reads the whole set in chunks (see "Paging and counting against NEO lists").

New keys (in `en_US.json`, `es_ES.json` and `es_AR.json`): `fiscalMonitor.col.errorCode` and the
seven `fiscalMonitor.sii.tipo.*`. The former hardcoded Spanish `SII_TIPO_NAMES` map in
`SiiMonitorSection.jsx` is gone.

## Status-pill click routing

`StatusPill` in `FmPrimitives.jsx` supports three click modes:

| Row state | Click action | Title (tooltip) |
|-----------|-------------|-----------------|
| Error (`isErrorStatus`) | Opens `ContactDetailModal` for the invoice's business partner | `fiscalMonitor.viewContact` |
| Pending (`isPendingStatus`) | Opens `InvoicePreviewModal` for the invoice | `fiscalMonitor.openInvoice` |
| Any other status | Not clickable | — |

`isPendingStatus` matches `PE` (SII) and `Pendiente` (TBAI). The `StatusPill` component accepts an optional `title` prop that overrides the default tooltip — callers that want the `openInvoice` label pass it explicitly.

For SII rows, the spec hint (`'sales-invoice'` or `'purchase-invoice'`) is derived from the active tab (Emitidas → sales, Recibidas → purchase) so `handleInvoiceOpen` tries the correct spec first. For TBAI rows the hint comes from `isSalesRow(row)` (`'sales-invoice'` or `'purchase-invoice'`, see "Direction column — sales vs. purchase").

## Certificate expiry banner (`CertExpiryBanner`)

`FiscalMonitorPage.jsx` renders `<CertExpiryBanner daysLeft={certDaysLeft} variant="subtle" />` immediately after the `OrgLead` header bar. The subtle variant is a thin strip (no icon card), less intrusive than the prominent variant used in fiscal-config.

`useCertExpiry.js` fetches cert status on mount and is shared between both fiscal pages. See the [fiscal-config](fiscal-config.md#certificate-expiry-banner-certexpirybanner) doc for threshold details and i18n keys. The subtle strip uses the same copy as the prominent card, including the expired, "vence hoy" and singular-day texts (ETP-6053), and the same non-dismissable rule for every critical case.

Debug: the debug panel exposes a "Cert expiry" toggle (None / 45d warn / 20d crit) that bypasses the API call and injects a mock `daysLeft` directly.

## Counts (no KPI cards)

The page no longer renders a row of KPI cards above each section: `FiscalMonitorPage.jsx` renders
only the SII / TBAI / VERI\*FACTU sections (since the design-system alignment of ETP-4088).
`FiscalKpiCards.jsx` is still in the folder, but nothing imports it.

The counts `useFiscalMonitor` computes (`computeKpis` → `kpis`) are shown as counters instead:

| Where | Counter |
|-------|---------|
| Page title | Record-count badge (`useSetPageMeta`, see "Interaction model") |
| `sii+tbai` system tabs | SII and TicketBAI totals |
| SII section | Emitidas / Recibidas badges |
| TBAI section | Todas / Enviadas / Rechazadas pill badges |
| VERI\*FACTU section | Correctas / Con problemas pill badges |

Each section receives `kpis` as a prop and reads only its own counters; a badge is hidden when its
count is 0. The selected tab / pill is reported up through `onTabChange` / `onFilterChange` and
stored in the page's `siiInitialTab` / `tbaiInitialFilter` / `veriInitialTab` state, which flows
back down as `initialTab` / `initialFilter`.

## Debug mode

Typing the sequence `debugfiscal` anywhere in the app (any page) activates the debug panel. State persists in `localStorage` under key `etendo-debug-fiscal` and survives page refresh. Typing the sequence again deactivates it.

`useDebugMode.js` manages activation using a module-level key buffer and a `Set` of React listener functions. This ensures all mounted instances of the hook respond simultaneously without polling.

When active, `FiscalMonitorDebugPanel` appears as a fixed dark panel (top-right, z-index 9999):
- **Profile override buttons** — clicking a profile renders that system's UI even without real config records in the DB. Clicking the active profile again clears the override and falls back to real data.
- **Cert expiry toggle** — three buttons (None / 45d warn / 20d crit) that inject a mock `daysLeft` into `useCertExpiry`, bypassing the API call.
- **Mock data toggle** — when on, section components receive `mockRows` from `fiscalMonitorMockData.js` instead of fetching from NEO. The tab/pill counts are computed from `MOCK_MONITOR_DATA` (counts match the actual mock row arrays).

`FiscalConfigDebugPanel` appears in the same position on `/fiscal-config` and allows deleting config records per system (SII, TBAI, Verifactu, certificate) for the current org — useful for resetting onboarding state during development.

## Mock data (`fiscalMonitorMockData.js`)

Three arrays with realistic Spanish invoice data:

| Export | System | Rows | Period |
|--------|--------|------|--------|
| `MOCK_SII_ROWS` | SII | 9 issued (April 2025) + 5 issued previous (March 2025) + 8 received (April 2025) + 4 received previous (March 2025) = 26 total | `_siiTab` field distinguishes the 4 variants; `aeatsiiEstado` uses 2-letter codes (CO/AE/IN/EE/PE) |
| `MOCK_TBAI_ROWS` | TBAI | 10 rows, May 2025 — 5 Recibido, 2 Rechazado, 1 Error, 2 Pendiente | `estado` field used for filtering; `invoice` = raw FK id, `invoiceIdentifier` = document number |
| `MOCK_VF_ROWS` | Verifactu | 8 rows — 4 aceptadas, 2 parcialmenteAceptadas, 1 rechazadas, 1 invalidas | `verifactuSendingStatus` field used for filtering |
| `MOCK_MONITOR_DATA` | All | KPI counts | Must always match the array lengths above |

## Refresh

Both `FiscalMonitorPage` and `FiscalConfigPage` expose a manual refresh control.

**FiscalMonitorPage:** The `OrgLead` bar replaces the static "Sincronizado" indicator with a `RefreshButton` component. When idle it shows a `RefreshCw` icon (Lucide). When loading the icon spins and the button is non-clickable. Clicking calls `refetch()` (re-loads profile + KPIs via `useFiscalMonitor`) and increments `refreshKey` — a counter passed as prop to all three section components. Each section adds `refreshKey` to its row-fetch `useEffect` dependency array, re-triggering the current tab/page/filter fetch without resetting those states.

**FiscalConfigPage:** A small `RefreshCw` icon button in the page header calls `refetch` from `useFiscalConfig`. No `refreshKey` propagation needed — section components re-render completely on `refetch`.

i18n key: `fiscalMonitor.refresh` → "Actualizar" / "Refresh".

## Fiscal Status in InvoicePreviewModal

**Related documents (ETP-5527):** `FiscalMonitorPage` passes `relatedDocs={getSalesRelatedDocs(previewSpec)}` to `InvoicePreviewModal`, so a sales invoice opened from the monitor lists the same related documents as its form (`SALES_RELATED_DOCS['sales-invoice']`); for a purchase invoice it is `null` and the preview keeps its legacy specs. See `docs/ui-customization.md` §7.a.

`StatsPanel` (inside `InvoicePreviewModal`) renders per-system submission status rows directly below the document "Estado" row. Visibility is driven by `getInvoiceFiscalTargets(specName, profile, territory)` — only rows where `showSii`/`showTbai`/`showVerifactu` is `true` are rendered. `territory` (the active TBAI config's `etsgSifTerritory`) additionally restricts purchase-invoice TBAI to the Bizkaia territory — see `purchase-invoice.md` §"TBAI territory gating for purchase invoices (Batuz) — ETP-5087"; sales invoices are unaffected.

Status is fetched by `useFiscalStatus(invoiceId, specName, profile, apiBaseUrl, orgId, territory)` from `tools/app-shell/src/windows/custom/shared/useFiscalStatus.js`. It queries in parallel (via `Promise.all`) once per active system on mount:

| System | Spec | Entity | FK field | Status field |
|--------|------|--------|----------|--------------|
| SII | `sii-monitor` | `issuedInvoices` (then `receivedInvoices` fallback) | `aeatsiiInvoice` | `aeatsiiEstado` |
| TBAI | `tbai-facturas-enviadas` | `sincronización` | `invoice` | `estado` |
| Verifactu | `monitor-verifactu` | `facturasAceptadas` → `facturasParcialmenteAceptadas` → `facturasRechazadas` → `facturasInválidas` (first match) | `invoice` | `verifactuSendingStatus` — raw DB code (CO/AE/ER/IN/PE) is normalized through `VF_STATUS_MAP` to a StatusPill key (`accepted`/`partiallyAccepted`/`rejected`/`invalid`/`pending`) before rendering |

No match → pill shows `PE` (SII/Verifactu) or `Pendiente` (TBAI). While fetching, rows show a skeleton shimmer.

i18n keys: `invoicePreview.fiscalStatus.sii`, `invoicePreview.fiscalStatus.tbai`, `invoicePreview.fiscalStatus.verifactu`.

## Interaction model

- Route: `/fiscal-monitor` (custom window).
- Implementation type: `layoutType: "custom"` — loaded from `customLoaders` in `tools/app-shell/src/windows/registry.js`.
- Entry point: `FiscalMonitorPage.jsx` — fetches profile + KPIs, renders OrgLead header, delegates to section components.
- Breadcrumb: `Impuestos / Monitor Fiscal` (`` `${ui('taxes')} / ${ui('fiscalMonitor.title')}` ``, `FiscalMonitorPage.jsx`; the window moved from Finanzas to the Impuestos menu group in ETP-6380, which also switched the window-name segment from the lowercase `fiscal.monitor.nav` key — now removed — to `fiscalMonitor.title`, so it matches the menu's "Monitor Fiscal"). ETP-4945 replaced the previous 4-segment string (`Configuración / Monitor de facturas / Sistema fiscal activo / {profile}`), which put the window under the wrong section and used a third, disagreeing translation for the window name.
- Page title: always the plain window name `ui('fiscalMonitor.title')` ("Monitor Fiscal" / "Fiscal Monitor", same as the menu), whatever the profile (ETP-6380). The active system (SII, TBAI, VERI*FACTU, ...) is shown in the page body, not in the title; the title used to be the system's label, and was empty with no fiscal system configured, still loading, on a load error or a conflict — and since TopBar renders the title and the breadcrumb only for a non-empty title, an organization with no fiscal system saw neither.
- Record count badge (next to the title): the profile's total — SII: issued + received, current period only (ETP-6598, the period the list shows); TBAI: total; SII + TBAI: both; VERI*FACTU: accepted + partially accepted + rejected + invalid, i.e. the "Correctas" + "Con problemas" pills. It is passed to `useSetPageMeta` as a dependency, because that hook re-publishes only on title/breadcrumb changes and its explicit deps: once the title stopped changing after loading (ETP-6380), the 0 published while the KPIs loaded stuck on screen.
- The page container uses `overflow-y: auto` so long multi-section views (e.g. `sii+tbai`) are scrollable within the fixed app shell container.

## Window-access gate (ETP-5395 Fix 3 follow-up)

**ETP-4802 update:** the guard no longer checks the real SII Monitor `AD_Window_ID` (`FEF76C3E…`). `FiscalMonitorPage.jsx` calls `useWindowAccess('fiscal-monitor')` and renders `WindowAccessGuard` with that feature id. The tier comes from the role's GO Access row (backend `GoFeatureAccess`, published as `windowAccess['fiscal-monitor']`), falling back to the legacy classic grant mirrored by `GoAccessLegacyMirror`. The SII Monitor window itself keeps its own classic access check. A `fiscal-monitor` row never widens that grant and is informational for narrowing: the page blocks only on `none`, which is never published while the classic grant exists, and the SII Monitor write path does not consult the row. The paragraph below describes the original ETP-5395 gate and still applies except for the id it checks.

`FiscalMonitorPage.jsx` is a fully hand-written custom page, so — despite menu.json carrying this window's own real `AD_Window_ID` (`FEF76C3E0F104F06A89AAD15A4A4A35C`) — it never automatically picked up the generic `useWindowAccess`/`WindowAccessGuard` gate `generate-frontend.js` wires into every generated window, the same class of gap ETP-4658 found and fixed for `financial-account`/`sales-invoice`/etc, and the same gap ETP-5395 already fixed for `organization`/`fiscal-config`. `useFiscalMonitor.js` reuses `fiscal-config`'s shared `fetchAllRows()` helper, whose HTTP-status-only error message would otherwise render raw under the generic `fiscalMonitor.errorTitle` heading, with no way to retry that could ever help a genuine permission denial. Fixed by adding the guard check right after `useSetPageMeta` (the last hook in the component), before `handleRefresh`/the render branches. The tier check respects `debugOverrideActive` (`!debugOverrideActive && windowAccessTier === 'none'`) — same posture as the existing `loading`/`error` gates just below it — so the developer-only debug/mock profile preview is never blocked by a real access-tier check.

**The data calls are gated by two more windows (ETP-6479).** The SPA guard above still checks only SII Monitor (`FEF76C3E0F104F06A89AAD15A4A4A35C`), and that is enough to open the page. But NEO checks window access on the window behind each spec the page reads, so the tabs also need:

| Tab | Spec | AD_Window_ID |
|-----|------|--------------|
| TicketBAI | `tbai-facturas-enviadas` | `71F24BF89DE748B483BE87594747D6FB` (TBAI Facturas Enviadas) |
| VERI*FACTU | `monitor-verifactu` | `F4675DAB02134762B66881DAE4672AD0` (Monitor Verifactu) |

A role that has the SII Monitor gate but lacks one of these opens the page and then gets "Error cargando datos … HTTP 403" on that tab. Since ETP-6479 the Finance template role is granted all three windows. The full rule is in `{etendo_root}/modules/com.etendoerp.go/docs/neo-headless.md`, section 8d (template roles, "Monitor fiscal is gated by three windows").

## Manual verification

1. Open `/fiscal-monitor` with an org that has no fiscal config — confirm the unconfigured empty state renders with the setup CTA buttons.
2. Open with an SII org — confirm no KPI cards are shown, only the SII section with its Emitidas/Recibidas tabs (each with a count badge) and the table. Switch between Emitidas/Recibidas and verify the table reloads. Confirm there is no status filter row and no "Periodo anterior" toggle anywhere in the section (ETP-5432).
3. Open with an SII+TBAI org — confirm a single card with the **SII** and **TicketBAI** system tabs (each with its count). The SII tab shows Emitidas/Recibidas as pills, with no period dropdown; the TicketBAI tab shows only the Enviadas/Rechazadas pills (no "Todas").
4. In the SII+TBAI view, select "Recibidas" in the SII tab, switch to TicketBAI and back — confirm "Recibidas" is still selected (tab state kept in the page).
5. Open with a VERI\*FACTU org — confirm the "Correctas" / "Con problemas" pills, and that "Con problemas" lists partially accepted, rejected and invalid invoices together, each with its own status pill. Confirm the columns are Invoice number · Operation type · CSV AEAT · Status · Error reason (no issuer NIF).
6. Type `debugfiscal` anywhere on the page — confirm the debug panel appears top-right. Select "SII+TBAI" and enable mock data — confirm both system tabs render mock rows and the tab/pill count badges match the row counts.
7. Switch tabs/pills in each section under mock data — confirm the rows change (e.g. TBAI "Rechazadas" shows 3 rows: the 2 `Rechazado` and the 1 `Error`).
8. Refresh the page with debug mode active — confirm the panel persists (localStorage). Type `debugfiscal` again — confirm it disappears.
9. Open `/fiscal-config` with debug mode active — confirm `FiscalConfigDebugPanel` appears and delete buttons work.
10. In the debug panel, enable "45d warn" — confirm the amber subtle strip appears below the OrgLead bar. Enable "20d crit" — confirm it turns red and the dismiss button disappears.
11. Click a Pending (PE) status pill on an SII row — confirm `InvoicePreviewModal` opens. Click a Pending (Pendiente) status pill on a TBAI row — confirm the same modal opens for that invoice.
12. In the debug panel, select TBAI (or SII+TBAI) and enable mock data — confirm rows `t4` and `t8` (Rechazado) and `t6` (Error) show red text in the dedicated "Error reason" column, with `t8` showing both reasons joined by ` | `. Confirm accepted (`Recibido`) and pending rows show a dash (`—`) in that column, not empty/missing text.
13. Compare `SiiMonitorSection`, `TbaiMonitorSection` and `VerifactuMonitorSection` side by side — confirm all three now show "Error reason" (or "Motivo error") as its own table column with its own header, not text under the status pill.
14. (ETP-5432 #6/#7) Open the TBAI section with a live org that has BOTH sales and purchase invoices synced. Confirm the Direction column shows "Emitida" (`info`, blue-ish) for sales rows and "Recibida" (`warn`, warm/amber) for purchase rows — not all rows collapsing to one direction. Click a purchase row's invoice number — confirm it opens as a `purchase-invoice` preview, not `sales-invoice`.
15. (ETP-5432 #9) Open the SII section for an org whose `fecha de acogida SII` (SII enrollment date) is AFTER some existing invoices' dates. Confirm those older invoices no longer appear in the SII counts/list/CSV export.

## Automated evidence

- `artifacts/fiscal-monitor/decisions.json` — `layoutType: "custom"`, window registered.
- `tools/app-shell/src/windows/registry.js` — `fiscal-monitor` in `customLoaders` at `customLoaders['fiscal-monitor']`.
- `tools/app-shell/src/windows/custom/fiscal-monitor/FiscalMonitorPage.jsx` — profile-routing orchestrator; debug mode integration; (ETP-5395 Fix 3 follow-up) gated by `useWindowAccess`/`WindowAccessGuard`, see "Window-access gate" above.
- `tools/app-shell/src/windows/custom/fiscal-monitor/__tests__/FiscalMonitorPage.vitest.jsx` — section-visibility-per-profile tests, plus (ETP-5395 Fix 3 follow-up) a `WindowAccessGuard`-renders-instead-of-the-sections regression test for a `'none'` access tier.
- `tools/app-shell/src/windows/custom/fiscal-monitor/useFiscalMonitor.js` — parallel config + monitor data fetcher; exports entity/spec constants for section components; fetches `resultadoValidación` (TBAI error reasons) in parallel with the TBAI count fetches, exposed as `tbaiValidationResults`. `fetchSiiParentId()` prefers the active `organizations` row (see "SII parentId resolution" above, ETP-5229). **ETP-5229 item #13:** the TBAI config fetch now pulls ALL rows (`fetchAllConfigRowsSafe`, reusing `fetchAllRows`/`earliestCutoverDate` exported from `fiscal-config/useFiscalConfig.js`) to derive `earliestTbaiCutoverDate`, exposed in the hook's state and applied via `buildCutoverCriteria()` (also exported) to `fetchTbaiData()`'s 5 count queries — see "Earliest-cutover-date gate on TBAI's counts/list/export" above. **ETP-5229 item #17:** the Verifactu config fetch was likewise switched from `fetchConfigRecord()` to `fetchAllConfigRowsSafe()` to derive `earliestVerifactuCutoverDate`, also exposed in the hook's state; `buildCutoverCriteria()` gained an optional `fieldName` param (new `VF_DATE_FIELD = 'invoiceDate'` constant, also exported) and `fetchVerifactuMonitorData()` gained a 3rd `cutoverDate` param, merged into its 4 count queries the same way TBAI's are. **ETP-5432 item #9:** SII now fetches ALL config rows via the same `fetchAllConfigRowsSafe()` (replacing the since-removed single-active-row `fetchConfigRecord()`), deriving `earliestSiiCutoverDate` and a new exported `SII_DATE_FIELD = 'invoiceDate'` constant; `fetchSiiMonitorData()` gained a 3rd `cutoverDate` param merged into its 4 count queries — see "Earliest-cutover-date gate on SII's counts/list/export" above.
- `tools/app-shell/src/windows/custom/fiscal-monitor/fiscalMonitor.utils.js` — `buildMonitorFetchPlan`, `computeKpis`, `pickMostRecentMotivo` (pure functions, fully tested). `pickMostRecentMotivo` builds the invoice → most-recent-`motivo` lookup used by `SiiMonitorSection`'s "Motivo error" header-empty fallback (ETP-4784 correction #2 — see above); since correction #4, it also skips a `*SiiData` row as a motivo source when that row's own `estadoRegistro` is not an error status (see "Fallback gated by the invoice's CURRENT status" above).
- `tools/app-shell/src/windows/custom/fiscal-monitor/FiscalKpiCards.jsx` — former clickable metric cards per system variant; **not rendered any more** (no component imports it, see "Counts (no KPI cards)").
- `tools/app-shell/src/windows/custom/fiscal-monitor/SiiMonitorSection.jsx` — emitidas/recibidas × actual/anterior; `onTabChange` callback with combined key; dedicated "Error reason" column (`aeatsiiErrorCode`/`aeatsiiErrorMsg`) between Status and CSV AEAT, same visual pattern as Verifactu's column (see "Same layout for all three monitors" above); `fetchSubtab()` also builds a `motivoMap` (invoice → most-recent `motivo`) from the already-fetched `*SiiData` response, used to fill the column when the header field is empty (see "Header-empty fallback" above). `handleExport()` re-fetches the `*SiiData` sibling entity independently and rebuilds an `exportMotivoMap` via `pickMostRecentMotivo()`, feeding `buildSiiExportCols(motivoMap)` — the CSV export's Error column applies the same fallback as the on-screen column (see "CSV export replicates the same fallback" above). Since correction #4, both the on-screen `errorMsg` and `buildSiiExportCols` gate the header/`motivoMap` fallback on `isErrorStatus(row.aeatsiiEstado)` — the invoice's CURRENT status — so a `*SiiData` history entry never resurfaces after the invoice moves out of an error state (see "Fallback gated by the invoice's CURRENT status" above). **ETP-5432:** the period toggle UI (standard segmented control + compact dropdown) was removed — see "Period toggle" above; `earliestCutoverDate` prop added (item #9), merged into `fetchSubtab()`/`handleExport()` via `buildCutoverCriteria(date, SII_DATE_FIELD)`.
- `tools/app-shell/src/windows/custom/fiscal-monitor/TbaiMonitorSection.jsx` — Todas (standalone only) / Enviadas / Rechazadas pills, server-side `estado` criteria per pill; `onFilterChange` callback; `buildValidationMap`/`validationResults` prop joins `resultadoValidación` error reasons onto a dedicated "Error reason" table column (see "Error reason (ETP-4784)" above); `buildTbaiExportCols` joins the same reasons into the CSV export. **ETP-5229 item #13:** new `earliestCutoverDate` prop, merged via `buildCutoverCriteria()` into the list fetch and CSV export criteria. **ETP-5229 item #14:** new `isSalesRow(row)` helper + Direction column (`fiscalMonitor.col.direction`) distinguishing sales/purchase invoices; the pending-status pill and invoice-number link now pick `'sales-invoice'`/`'purchase-invoice'` per row instead of a hardcoded spec hint — see "Direction column — sales vs. purchase" above. **ETP-5432 #6/#7:** `isSalesRow` fixed to read the correct DAL property (`salesTransaction`, requested via a new `TBAI_EXTRA_PROPERTIES` `_extraProperties` constant) instead of the never-populated `issotrx`; **ETP-5432:** the purchase/"Recibida" badge changed from `neutral` to the warm `warn` `fm-pill` variant — see "Direction column" follow-ups above.
- `tools/app-shell/src/windows/custom/fiscal-monitor/VerifactuMonitorSection.jsx` — "Correctas" / "Con problemas" pills over the four status entities; `onTabChange` callback. **ETP-5229 item #17:** new `earliestCutoverDate` prop, merged via `buildCutoverCriteria(date, VF_DATE_FIELD)` into `fetchCorrect`/`fetchProblems` and the CSV export's params — same mechanism as `TbaiMonitorSection`'s prop above, now possible since the backing view projects `invoiceDate` (see "Verifactu — gap closed" above).
- `tools/app-shell/src/windows/custom/fiscal-monitor/fmtDateUtils.js` — pure `fmtDate` helper (no React deps); converts `YYYY-MM-DD` → `DD/MM/YYYY`, passes through already-formatted dates, returns `'—'` for falsy input. Importable in Node.js tests without any alias setup.
- `tools/app-shell/src/windows/custom/fiscal-monitor/FmPrimitives.jsx` — shared `StatusPill`, `NumFactura`, `Pager`, `RowActionBtn` primitives; `isPendingStatus`/`PENDING_STATUSES` and error-status helpers; re-exports `fmtDate` from `fmtDateUtils.js` and `PAGE_SIZE = 20`.
- `tools/app-shell/src/windows/custom/fiscal-monitor/useDebugMode.js` — module-level keystroke sequence listener; localStorage persistence; multi-instance sync via listener Set.
- `tools/app-shell/src/windows/custom/fiscal-monitor/FiscalMonitorDebugPanel.jsx` — profile override + cert expiry toggle + mock data toggle panel.
- `tools/app-shell/src/windows/custom/fiscal-config/useCertExpiry.js` — `daysUntil` pure helper (re-exported from `certExpiryUtils.js`) + `useCertExpiry` hook; shared by fiscal-config and fiscal-monitor pages. Sources auth via `useApiFetch` — no token prop needed. Resets `daysLeft` to `null` immediately before each new fetch and on unmount. Uses `AbortController` to cancel in-flight requests on unmount or deps change, preventing stale responses from resolving after the component is gone or the org has switched.
- `tools/app-shell/src/windows/custom/fiscal-config/CertExpiryBanner.jsx` — cert expiry warning strip/card; `variant="subtle"` used here, `variant="prominent"` in fiscal-config.
- `tools/app-shell/src/windows/custom/shared/SifSendingModal.jsx` — shared confirm/sending/results modal with simulated progress bar; used by `SifSendModalHost` (invoice form kebab), `useSifRowSendAction` (invoice grid row kebab) and `InvoicePreviewModal`.
- `tools/app-shell/src/windows/custom/fiscal-config/FiscalConfigDebugPanel.jsx` — config record deletion panel (shared debug mode).
- `tools/app-shell/src/windows/custom/fiscal-monitor/fiscalMonitorMockData.js` — realistic multi-system mock rows + matching KPI counts; `MOCK_TBAI_VALIDATION_RESULTS` — mock error reasons joined to `MOCK_TBAI_ROWS` by `tbaiSyncinvoiceID`.
- `tools/app-shell/src/windows/custom/fiscal-monitor/fiscal-monitor.css` — `.fm-*` design-system CSS; `overflow-y: auto` on `.fm-page` for scroll in fixed shell.
- `tools/app-shell/src/windows/custom/fiscal-monitor/__tests__/useFiscalMonitor.vitest.js` (+ `.activeRow`, `.cutoverDate`, `.verifactuCutoverDate` siblings) — the hook per profile: config detection, counts, active-row preference for the SII `parentId`, the per-system cutover criteria (SII received count on `accountingDate`, ETP-6598) and the exact-count parameters (`_noCount=false`).
- `tools/app-shell/src/windows/custom/fiscal-monitor/__tests__/SiiMonitorSection.vitest.jsx` (+ `.export`, `.formatAmount`, `.selectedRow` siblings) — tabs, compact mode, `mockRows` bypass, export button; the Emitidas / Recibidas badges count the current period only (ETP-6598); paging through a fake NEO list with no duplicate and no gap.
- `tools/app-shell/src/windows/custom/fiscal-monitor/__tests__/SiiMonitorSection.errorReason.vitest.jsx` — render tests for the ETP-4784 correction #2 fallback: header `aeatsiiErrorMsg` wins over SiiData `motivo` when present; falls back to SiiData `motivo` when the header is empty and there is one row; picks the most-recent `motivo` when there are 2+ SiiData rows for the invoice; shows a dash when the header is empty and there are no SiiData rows. Correction #4 adds: hides the SiiData motivo when the invoice's CURRENT status is Aceptado/`CO` (the reported purchase-invoice-10000009 repro), and confirms the fallback still shows when the current status IS an error (`EE`). `isErrorStatus` is mocked with real IN/EE/AE matching (no longer a stub returning `false`) so the new gate is actually exercised.
- `tools/app-shell/src/windows/custom/fiscal-monitor/__tests__/fiscalMonitor.utils.vitest.js` — `pickMostRecentMotivo` tests: single row, most-recent-by-date across 2+ rows, `updated`/`created` fallback when `fechaltimaModificacinSII` is blank (mirrors the real ETP-4784 sample), no-invoice-FK skip, null/undefined/empty input, multi-invoice isolation. Correction #4 adds: skips a row whose own `estadoRegistro` is not an error status (`CO`); still picks a row whose `estadoRegistro` IS an error status; picks the most-recent ERROR row while skipping a later successful (`CO`) row for the same invoice; treats a missing `estadoRegistro` as unknown (back-compat).
- `tools/app-shell/src/windows/custom/fiscal-monitor/__tests__/SiiMonitorSection.export.errorReason.vitest.jsx` — ETP-4784 correction #3: exercises `handleExport()` end to end (real `fetchCsvAndDownload`/`buildCsvAndDownload`, mocked `apiFetch`) and asserts the downloaded CSV blob contains the SiiData `motivo` when the header `aeatsiiErrorMsg` is empty, and prefers the header message over `motivo` when both are present. Correction #4 adds: excludes the SiiData motivo from the export when the invoice's CURRENT status is Aceptado (`CO`); `isErrorStatus` is now real (`vi.importActual`), not stubbed to `false`, since the export gate depends on it.
- `tools/app-shell/src/windows/custom/fiscal-monitor/__tests__/TbaiMonitorSection.vitest.jsx` (+ `.direction`, `.export`, `.selectedRow` siblings) — filter pills ("Todas" only standalone), column headers, export; `.direction` also covers the translated Direction / Signature / Status CSV values (ETP-6598).
- `tools/app-shell/src/windows/custom/fiscal-monitor/__tests__/TbaiMonitorSection.errorReason.vitest.jsx` — 6 render tests: dash in the Error Reason column for accepted rows, `[codigo] descripcion` for a single reason, all N reasons joined for a multi-reason row, dash for an error row with no matching result, the reason renders in its own `<td>` separate from the status-pill cell, no crash when `validationResults` is undefined.
- `tools/app-shell/src/windows/custom/fiscal-monitor/__tests__/FiscalMonitorPage.tbaiValidation.vitest.jsx` — verifies `FiscalMonitorPage` threads `tbaiValidationResults` from `useFiscalMonitor` to `TbaiMonitorSection`'s `validationResults` prop (standalone `tbai` profile).
- `tools/app-shell/src/windows/custom/fiscal-monitor/__tests__/fiscalMonitorMockData.test.js` — `MOCK_TBAI_VALIDATION_RESULTS` integrity: every `tbaiSyncinvoiceID` resolves to an existing `MOCK_TBAI_ROWS` row in `Rechazado`/`Error` state, every entry has `codigo`+`descripcion`, at least one row has >1 result.
- `tools/app-shell/src/windows/custom/fiscal-monitor/__tests__/fmtDateUtils.test.js` — 12 tests: exports guard, null/falsy → `'—'`, ISO→DD/MM/YYYY conversion, already-formatted pass-through, invalid/non-date inputs. Imports `fmtDate` from the real module (no local copy).
- `tools/app-shell/src/windows/custom/fiscal-monitor/__tests__/FmPrimitives.components.vitest.jsx` — `RowActionBtn`, `ExportIcon`, `StatusPill` and `statusLabel` (the translated pill text the CSV exports reuse, ETP-6598).
- `tools/app-shell/src/windows/custom/fiscal-monitor/__tests__/fmPaging.vitest.js` — the NEO paging contract of "Paging and counting against NEO lists": peek row on an inclusive range, 109 rows paged with no duplicate and no gap whatever the estimated `totalRows` says, `mergePage` ending the list on a page with no new row, `fetchAllListRows` reading every chunk (ETP-6598). Runs against `testHelpers/fakeNeoList.js`, a fake NEO list endpoint that reproduces `DefaultJsonDataService`'s paging, estimate and restart-from-0 behaviour.
- `tools/app-shell/src/windows/custom/fiscal-monitor/__tests__/fetchCsvAndDownload.vitest.js` and `buildCsvAndDownload.vitest.js` — the export path: request shape, HTTP error handling, every row exported (more than NEO's default 101), cell neutralization.
- `tools/app-shell/src/windows/custom/fiscal-monitor/__tests__/VerifactuMonitorSection.vitest.jsx` (+ `.cutoverDate`, `.export`, `.pendingStatus`, `.selectedRow` siblings) — pills, columns, the Resolver Error button enabled for a same-status `ER` selection (ETP-6598), exports with translated headers and statuses.
- `tools/app-shell/src/windows/custom/fiscal-monitor/__tests__/VfSolveErrorModal.vitest.jsx` (+ `.serialization`) — the three modes: `IN` (correct the same invoice), `AE` (mark as subsanación), `ER` (informational only, single and multi title, ETP-6598).
- `tools/app-shell/src/windows/custom/shared/__tests__/SifSendingModal.batuzResultCopy.i18n.vitest.jsx` and `SifSendingModal.saveBeforeSend.vitest.jsx` — the shared send modal's result copy and its save-before-send step.
- `e2e/tests/flows/fiscal/fiscal-monitor.mocked.spec.js` — 4 Playwright mocked E2E tests: the SII section renders with no current/previous period toggle, the Verifactu tab empty state, an error-status pill opens the Contact Detail popup, and the Contact Detail Tax ID Key dropdown lists the selector options; all assertions use `t()` i18n helper.
- i18n: 40+ `fiscalMonitor.*` keys in `en_US.json` / `es_ES.json`; all user-visible strings go through `useUI()`. E2E tests resolved via `e2e/tests/helpers/i18n.js` (locale-switchable).

## Bespoke grid personal views

The bespoke TBAI and SII lists use the existing personal-view contract. TBAI keeps `tbai-facturas-enviadas` / `sincronización`; SII uses `sii-monitor` and the active existing invoice entity (`issuedInvoices`, `receivedInvoices` or its previous-period counterpart). Selection stays fixed, and invoice/status actions, filtering, pagination and export retain their behavior. Verifactu remains blocked because its combined status rows span multiple entities.

The full app-shell `npm run test:all` suite and `npm run build` passed. Browser smoke covered Sales Order only, not these grids; authenticated preference persistence and human QA remain pending. See [the bespoke-grid inventory](../bespoke-grid-views.md) for verification boundaries.
