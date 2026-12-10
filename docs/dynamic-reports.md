# Dynamic (interactive) reports — engine notes

`DynamicReportView` (`tools/app-shell/src/components/reports/dynamic/`) is the shared interactive view of every report in `DYNAMIC_REPORT_IDS`, behind a flag: Profit & Loss on `dynamic-reports`, Balance Sheet and Trial Balance on `dynamic-balance-reports` (`REPORT_FLAG` in `dynamicReports.js`, ETP-6083), the Stock report on `dynamic-reports` (ETP-6417). Report-specific behaviour is documented per window (`docs/generated-custom-windows/<report>.md`); what is true for all of them lives here.

## Base layout and contract opt-outs (ETP-6511)

Every dynamic report renders in one layout, so a design change is made once. Three pieces:

- **`DynamicReportLayout.jsx`**: render only; it drops the panel (`filters: 'none'`) and the sheets (`drill: false`) from the resolved `layout`. Zones: `toolbar` (Cancelar + exports), `filters` ("Personalizar informe"), `report` (the sheet: title, chips, balance/KPIs, table) and `overlays` (the drill-down and result sheets, always on the right). It knows nothing about reports or data.
- **`useReportLayout(report, { emit, restored })`**: the template state for any view: the resolved opt-outs, the panel (`collapsed`, `collapsible`, focus, `report_panel_toggled`), `togglePanel`, `onToggleCollapsed` (undefined unless collapsible, so the panel draws no collapse button), `autoCollapse(key)` and `side`. A future view with its own body (Stock, Aging, …) calls the same hook and renders the same layout. How a non-tree body plugs in is designed by the first such report, not here.
- **`reportLayout.js`**: `REPORT_LAYOUT.filtersSide` (`'left'` by default) is the one place that decides the arrangement for **every** report. `'right'` reverses the row visually: the DOM order stays filters → report, so tab and screen-reader order do not change. The panel's border and both carets (open panel and collapsed strip) follow it. It is a code constant, not a user or tenant setting. On a phone the panel is always on top.

**Mobile default.** With nothing saved, a screen narrower than Tailwind's `md` (768 px) opens with the panel collapsed (the bar on top), so the report gets the screen. A saved choice always wins (`useReportPanelCollapsed` `read()`), and the default is never written.

**Opt-outs: the contract's `layout` key.** Core's `buildReportDescriptor` forwards it (the dev engine too), so nothing in the view names a report. Every key defaults to today's behaviour: a contract without `layout`, or a core too old to forward it, renders the full template. Unknown keys and invalid values are ignored (`resolveReportLayout`).

| Key | Values | Default | Effect |
|-----|--------|---------|--------|
| `filters` | `"collapsible"` \| `"fixed"` \| `"none"` | `"collapsible"` | `fixed`: always open, no collapse button, ignores the saved state, `autoCollapseOn` and the mobile default (on a phone it keeps taking up to 60 vh). `none`: no panel at all; only for a report whose query parameters all have defaults (org = the selected org, dates = the opening period), since nothing can change them |
| `chips` | boolean | `true` | `false` hides the whole context line under the title: the period, the organization and the active-filter chips. With a collapsible panel the chips are the only trace of the active filters while it is collapsed: a poor combination |
| `exports` | subset of `["pdf","xlsx","csv","html"]` | `["pdf","xlsx","csv"]` | The export buttons, in that fixed order, limited to the contract's `outputs`; `[]` hides them. **`html` limit:** today `format: 'html'` renders the interactive **preview** (`report-api.js`; drill links use `data-report-action`, relayed as messages by `reportActionBridge.js`), and the old viewer hides it from downloads on purpose (ETP-5013). A report that offers `html` must make its download self-contained first |
| `autoCollapseOn` | subset of `["columns","compare"]` | `["columns"]` | What folds the panel by itself, for the session only: `columns` = picking Mes/Trimestre, `compare` = turning a comparison on. A link restored with that state folds it silently. The event is `report_panel_toggled { trigger: 'auto_<key>' }`. The key names state the **body's view** owns: `DynamicReportView` implements both; another view must call `autoCollapse(key)` itself |
| `drill` | boolean | `true` | `false`: no row opens the ledger or the result explanation, and the sheets are not mounted. The view nulls the row handlers; the layout cannot stop a click inside the body |

## How a report joins the engine (ETP-6084)

Two shapes exist. The period engine (P&L and, since ETP-6083, the balance sheet) reads a `report-periods` tree. A **chart-tree** report (Trial Balance) reads the chart of accounts directly; it declares:

- **`tree: 'chart'`** in the contract. Without it nothing below applies.
- **`sql.treeQuery`**: one row per chart node with a posted descendant up to `__DATETO__`: `node_id, parent_id, value, name, elementlevel, sort_path, account_id`, `dimension_id` (NULL) and its own amounts `opening_balance, activity_debit, activity_credit, closing_balance` (raw sums, may be negative). With grouping, extra rows per (S leaf, dimension value) carry `dimension_id` / `dimension_name`. No LIMIT.
- **`sql.periodQuery`**: `WITH buckets(idx, f, t, sf, st, pf, pt) AS (VALUES __PERIODS__)`; one row per (idx, account_id[, dimension_id]) with the four amounts for the range, `_sly` and `_prev`. `__DATEFROM__` / `__DATETO__` are the hull and `__COMPARETO__` is `'false'`: use the bucket's own dates.
- **`amountColumns`**: `[{ field, labelKey, compare: 'never' | 'optional' | 'always' }]`. `always` compares with a variation, `optional` only behind `compareMovements`.
- **Filters and toggles come from the contract**: visible `search` parameters become pickers, visible `toggle` parameters become option switches (persisted in the URL when they differ from the default), `groupBy` options become the grouping. The view does not read `visibleIf`.

`/query` answers `{ kind: 'tree', rows, totals, balance }`: each row carries `opening/debit/credit/closing` plus `cells[i][field] = { amount, sly, prev }`; `balance` is `{ balanced, debitCreditDiff, closingDiff }`.

**`dynamicOnly`.** A parameter or section with `"dynamicOnly": true` is skipped by the old viewer's panel and shown only by the dynamic one (the Trial Balance's `compareTo`, `showOnlyAccountsWithValue` and "Comparación"). A report with `tree: 'chart'` opens the dynamic view only when its descriptor carries `tree` (`opensDynamicView`), else the old viewer.

**`columns` vs `compareTo`.** `reportOffers` offers Columnas only with a hidden `columns` parameter, and the comparison with `compareTo`. The Trial Balance declares `compareTo` alone (comparison without month/quarter columns); P&L and balance sheet declare both.

**`/render`** takes the chart path only when `expandedNodeIds` is sent and the report is `tree: 'chart'`. Extra inputs: `visibleNodeIds` (comma-joined, dimension rows use composite ids such as `S1|bp1`; wins over `expandedNodeIds` and is the exact set of rows on screen) and `compareMovements`. The response carries `meta.chartTotals`, `meta.chartBalance` and `meta.compareMovements`.

**No row cap on the chart `/query`.** `treeQuery` and `periodQuery` are not limited (a cap would drop chart nodes); only the statement timeout applies, so a large account x dimension grouping can be heavy.

**Descriptor forwarding.** The report descriptor (core `buildReportDescriptor`, dev engine `report-api.js` `listReports`, only when the loaded core has the chart path) forwards `tree` and `amountColumns`; if a descriptor drops them the report silently renders as a P&L.

## A non-tree body: the entry list (ETP-6513)

The Journal (`report-journal-entries`) is not an account tree. It declares **`body: 'entries'`** in the contract, and `ReportViewerPage` opens `DynamicJournalView` instead of `DynamicReportView` (both share `reportChrome.jsx` for the top bar, chips, error line and render download, and `useReportState.js` for the defaults, the state and the URL sync; the Stock view, `DynamicStockView`, uses the same `reportChrome.jsx` pieces). The descriptor forwards `body` only when the contract declares it (`buildReportDescriptor`; `NEEDS_DESCRIPTOR` in `dynamicReports.js` keeps the report on the old viewer while the loaded descriptor lacks it).

- **Rows.** `/query` returns the contract's plain rows (one per journal line). The client folds them into entries with core `toJournalEntries` (`cli/src/report-grouping.js`): key `fact_acct_group_id|day`, entry number, document type, document number, family, contact, description, lines, debit, credit, `balanced` and `partial`. `balanced` is the whole entry: the Journal SQL returns `entry_balanced` (all the entry's lines, within the same 0.005 as `BALANCE_TOLERANCE`) and `entry_partial` (a line filter left out some lines) on every row, because the lines a filter returns need not add up; rows without the flag (mocks) fall back to the sum of the lines received. The view shows a muted note when any entry is partial. Search (`searchJournalEntries`, over the document type as shown: the view relabels it with `docTypeLabel` first, so a search for what the row says finds it), sort (`sortJournalEntries`, stable, `date` or `entry`, asc/desc) and grouping (`groupJournalEntries`: none, `day`, `month`, `family`) run on the client; the list pages 100 entries at a time.
- **New parameter types.** A visible **`list`** parameter with `multi: true` becomes a checkbox group (value: the checked option values in option order, comma-joined; `applyPlaceholders` turns `= 'a,b'` into `IN (...)`). A visible **`number`** parameter becomes a numeric input. Both are persisted in the URL (`spec.lists` keeps only known options; `spec.numbers` accepts 1 to 9 digits) and both count as filter types for the telemetry (`FILTER_TYPES`).
- **Export.** `/render` builds `meta.journal` (`buildRenderJournal`) only when `body === 'entries'` and the hidden `expandedEntries` parameter is sent (`'all'`, `'none'` or the comma-joined open entry keys). `entryKeys` restricts the entries to the searched ones (`'none'` when the search matches nothing; absent means all), `entrySort` is `date|entry[:desc]` and `entryGroupBy` is a grouping. `meta.journal` is `{ by, groups: [{ key, label, entries, debit, credit }], totals: { debit, credit, entries, unbalanced } }`. Without `expandedEntries` the templates render exactly as before (the old viewer's path).
- **Drill.** The drill panel opens at the entry (`startEntry = { id, display }`); a line's account opens that account's ledger in the same panel (`canOpenLedger`), with crumbs report › entry › account.
- **Document type.** The screen labels the type with core `docTypeLabel` (`cli/src/report-i18n.js`), the same rule the templates' `translateDocType` applies, so the screen and the export say the same thing.

Functional reference: `docs/generated-custom-windows/report-journal-entries.md`.

## A non-tree body: the account blocks (ETP-6512)

The General Ledger (`report-general-ledger`) declares **`body: 'ledger'`**, and `ReportViewerPage` opens `DynamicLedgerView` (`DYNAMIC_BODY_VIEWS`). Same chrome and state hooks as the Journal; `NEEDS_DESCRIPTOR` keeps it on the old viewer until the descriptor carries `body`.

- **Rows.** `/query` returns one row per line plus `openingRows` (`openingQuery`, the balance before `dateFrom`), both for the whole period (no limit; a year of the biggest client is ~1,300 lines). Core `toLedgerAccounts` (`cli/src/report-grouping.js`) folds them into one block per account in code order: `opening` (`foldOpeningBalance`), the lines with their `runningBalance`, `debit`, `credit`, `movement`, `closing`. Each line carries the entry number, the document type as printed (`docTypeLabel`), the document number, and `document` / `detail` (the two printed cells). `includeZero` adds the accounts with an opening balance and no line.
- **On screen.** `shapeLedger` applies the search, the order and the grouping, and returns `{ by, sort, accounts: [{ ...account, groups }], totals }`.
  - The search hides lines; the running balance and the sums stay the real ones. An account whose code or name matches keeps all its lines. Amounts match plain, fixed or grouped either way, with no locale formatter, so the screen and the export match the same lines.
  - `sort: 'amount'` orders by |debit − credit| and blanks the running balance.
  - `groupBy` (`bpartner`, `product`, `project`, `costcenter`, the contract's `groupByValue`s) groups the lines within each account. Each group gets its own opening and running balance, as the old grouped export did. A contact / product / … with an opening balance and no line in the period still gets its group (opening = closing), so the groups add up to the account.
  - Accounts start open. The list pages 300 lines at a time (a closed account costs none).
- **Parameters.**
  - `accountIds`: an `account` picker, `multi`, `dynamicOnly`, on `ev.value` in both queries. The selector id is the code; the chips show codes only. The panel lets a `multi` account picker take a list; a range bound stays one account.
  - `includeClosingEntries`: the Trial Balance's clause and default (false), in `query` only. The TB's opening has no R/C filter either, so the GL equals the TB for the same filters.
  - `includeZero`: `dynamicOnly`, screen and export only.
  - The toggles and `groupBy` are persisted in the URL like a chart-tree report's (`chartSpec`).
- **Export.** `/render` builds `meta.ledger` (`buildRenderLedger`) only when `body === 'ledger'` and the hidden `expandedAccounts` is sent (`'all'`, `'none'` or the comma-joined open codes). The other hidden parameters are `ledgerSearch`, `ledgerSort` (`date` | `amount`) and `ledgerGroupBy`, plus `includeZero`. Each account carries `expanded` and `showLines` (what a flat xlsx / csv row set prints: the lines, or one row with the period sums). Without `expandedAccounts` the templates render byte for byte as before.
- **Drill.** A line's entry number opens the drill panel at the entry (`startEntry = { id, display, accountValue }`; `accountValue` highlights that account's lines). The ledger step of every drill panel offers **"Abrir mayor completo"** (`canOpenFullLedger`, `ledgerReportUrl`). It opens the full General Ledger in a new tab with the same account, period, org, dimensions, closing-entries toggle and, when on, the Trial Balance's `openingEntryAmount` (a hidden param the ledger view keeps as the link set it and sends with its query and export, so its opening is the row's). It also adds `src=drilldown`: `ReportViewerPage` reads it once when the report opens (telemetry `source: 'drilldown'`) and the first URL write (`writeReportUrlState`) drops it, so a reload counts as a deep link. `ledgerParams` carries the TB's `includeClosingEntries` and forces it on for a balance at a date (Balance Sheet), so the drill's numbers match the clicked cell.
- **SQL.** The query reuses the Journal's delimited entry-number CTE verbatim (so both reports number an entry the same) plus its `entry_docs` and document-type expressions.

Functional reference: `docs/generated-custom-windows/report-general-ledger.md`.

## A non-tree body built by its handler: the tax tree (ETP-6618)

The Tax Report (`tax-report`) declares **`body: 'taxes'`**, and `ReportViewerPage` opens `DynamicTaxView` (`DYNAMIC_BODY_VIEWS`). It is the first dynamic report whose data does not come from `/query` (SQL contracts only): it is a `source: neo` report, and **everything is computed by its NEO handler** (`TaxReportHandler` → `TaxReportView` in `com.etendoerp.go`), so the screen, the export and the MCP (`generate_tax_report`) read one answer.

- **Flag.** Backend-only `dynamic-tax-report`, per account. The SPA has no web key: `useDynamicReportFlags` reads `capabilities.dynamicTaxReport` (`DYNAMIC_TAX_REPORT_CAPABILITY`) and `opensDynamicView` keys `tax-report` on it, independent of `dynamic-reports` / `dynamic-balance-reports`. `NEEDS_DESCRIPTOR` keeps the classic viewer until the descriptor carries `body`. Off, the handler answers byte for byte as before and the MCP schema is the old one.
- **Request.** `useReportQuery`'s `endpoint` option (`{ url, baseUrl, body, select }`) POSTs the view state straight to `/sws/neo/tax-report` with the same debounce and abort as `/query`, and picks `response.data`. The body carries `orgId`, `dateFrom`, `dateTo`, `dateType`, `bPartnerId`, `taxIds`, `taxCategoryIds`, `transactionType`, `taxType`, `currencyId` (blank = the org's currency), `groupBy` (`tax` | `category` | `rateContact`), `search`, `sort` (`date` | `amount`) and `sortDirection`. `dateType` is the contract's `acct` | `operation`, the set the handler also declares with the flag on (the legacy `invoiced` is read as `operation`). An unknown `groupBy` / `sort` / `sortDirection` / `dateType` answers a 400 with `field` and `allowedValues`.
- **Answer.** `response.data.view` = `{ groupBy, sort, sortDirection, search, taxIds, taxCategoryIds, sides: [{ side, taxBaseAmt, taxAmt, totalAmt, invoiceCount, contactCount, groups }], kpis: [{ id, type, value }] }`. A group is `{ key, level, id, label, rate, bpTaxId, amounts, invoiceCount, contactCount, groups | invoices }`; an invoice carries `docNo`, `docType` (the four localized names: sales / purchase, invoice / corrective), `docDate`, `acctDate`, contact, NIF, rate and its amounts. The screen computes nothing. It is the whole answer with the flag on: the classic `purchase` / `sales` sections are not built, and `taxId`, `showDetails`, `groupByBp` and `bpNameType` are neither declared nor read (REST and MCP alike).
- **On screen.** Default period: the current natural quarter up to today (not the fiscal year). Desde / Hasta come from the contract's `dynamicLabel` on `dateFrom` / `dateTo` (the view reads `dynamicLabel ?? label`, as Stock does); the classic viewer keeps "Desde Fecha / Hasta Fecha"; the view's exports send `dynamicLabels: true`, so their filter grid prints Desde / Hasta too. The invoice columns are Nº Doc., Tipo Doc., Fecha Doc., Fecha Contable, Contacto, NIF/CIF, País, Región, then rate, base, tax and total (the PDF prints the same twelve; side and group bands span the first eight); both dates always, whatever Tipo de Fecha filters on, and never wrapped (screen `whitespace-nowrap`, PDF `td.tax-date`). A side the filters leave with no invoice is not in `view.sides`, so neither the screen nor the export prints its band. Defaults: Ventas / Cobros, grouping by tax, the invoices collapsed (every group above them open). The KPI cards come from `view.kpis` (withholding labels when Tipo impuesto = Retención; Diferencia shows the form-303 disclaimer). The grouping select has no "Sin agrupar" (`groupByNone={false}`). Carets, expand all and collapse all are screen state only: the fold is core's `taxGroupOpener` (the same `all` / `none` / `default` bases the export reads) plus the groups the user flipped, and the rows are core's `taxViewRows`, the function `buildRenderTaxes` prints, so the screen and the export list the same rows. The head is the shared `ListTableHead` with `caretColumn={false}` (the carets sit inline in the first column, indented by depth), and the table scrolls in the shared `StickyHScroll`, so the horizontal scrollbar stays visible on a tall table. Nº Doc. opens `sales-invoice` / `purchase-invoice` by side in a new tab (`report_drilldown`). The list pages 300 rows at a time.
- **Panel.** The shared `DynamicReportPanel` with two generic additions: `selects` (single selects by section: `dateType` in Periodo, `transactionType`, `taxType` and `currencyId` in Alcance) and `groupByNone`. The pickers `taxIds` (`tax`) and `taxCategoryIds` (`tax-category`) are `multi`, `dynamicOnly` contract parameters; `PICKER_SELECTORS` includes both, and `ReportSelectorsServlet` resolves both by `ids`. Both read the client's rows and System's (`ad_client_id IN (<client>, '0')`: most taxes and categories are System) and list inactive ones after the active ones with `active: "N"`, which `PopupMultiSelector` marks "(inactivo)" (`selectorOptionInactive`; a selector that sends no `active` renders as before). Both pickers are `paged`: they load further pages as they scroll, so every tax is reachable without typing. The dev twin (`vite-plugins/report-api.js`) mirrors it; go `docs/neo-headless.md` §4.18. `bpNameType` is not offered: the view always shows the Razón Social (`c_bpartner.name`).
- **No `groupBy` contract parameter.** Core's `resolveGrouping` folds the rows of a report that declares one; the grouping is view state sent to the handler.
- **Export.** `/render` builds `meta.taxes` (core `buildRenderTaxes`) only when the hidden `expandedGroups` is sent (`all`, `none`, `default` or the open group keys) and the answer carries `view`; otherwise the three templates render the classic layout from `purchase` / `sales`, which the handler answers only with the flag off. The classic viewer therefore always sends `expandedGroups: 'default'` for a `body: 'taxes'` report (`classicRenderParams` in `dynamicReports.js`): flag off, the answer has no `view` and the classic layout prints exactly as before; flag on but the classic viewer opened anyway (the capability map failed, which reads off), the view prints with its default fold instead of an empty classic layout. PDF prints the KPIs and the tree as shown; Excel and CSV print one row per shown row with its section, its group path and its row type (section total, group total, invoice), so totals can be filtered out before summing. Every CSV cell goes through `{{{csvField}}}`.
- **Core version.** `DynamicTaxView` imports `taxViewRows`, `taxGroupOpener` and `TAX_EXPAND_*` from `@etendo-ai/schema-forge-cli/src/report-grouping.js`; the pinned 0.3.143 lacks them, so without `LOCAL_CORE` the SPA does not build until core (0b59ffd38 / 6110c34f8) is published and the `@etendo-ai/schema-forge-cli` pin is bumped. Core first, then the bump in the same sf PR, before merge (`docs/repo-topology.md`; open item `core-pin-bump` in `flags-registry.json`).
- **Telemetry.** `specName: "tax-report"`; new filter types `tax`, `tax_category`, `tax_type`, `transaction_type`, `date_type`, `currency` (grouping reuses `grouping`).
- **Not persisted in the URL** (open item `tax-view-url-state` in `flags-registry.json`): grouping, sort and the selects; the period, the org and the pickers are.

Functional reference: `docs/generated-custom-windows/tax-report.md`.

## Aging reports (`body: 'aging'`, ETP-6631)

Antigüedad de Cobros (`aging-receivable`) declares **`body: 'aging'`**, and `ReportViewerPage` opens `DynamicAgingView` (`DYNAMIC_BODY_VIEWS`; panel `DynamicAgingPanel`, table `DynamicAgingTable`, pure helpers `agingReport.js`). Like the Tax Report it is a `source: neo` report: **the figures come from its NEO handler** (`AgingReportHandler` in `com.etendoerp.go`), so the screen, the exports and the MCP `generate_aging_*` tools read one answer. Nothing in the view names a report.

- **Flag.** Frontend-only `treasury-aging-reports` (`TREASURY_AGING_REPORTS` in `flag-keys.js`), keyed in `REPORT_FLAG` and, in `NEEDS_DESCRIPTOR`, on `['body', 'aging']` (against a core whose descriptor lacks `body` the classic viewer stays). The handler answers the same whatever the flag says; the flag only picks the viewer and moves the Treasury "Reports" menu entry (see `flagPosition` in `docs/window-templates.md`). Off (default) = the classic viewer and the old menu, unchanged. **Do not turn it on for anyone until ETP-6632 (Antigüedad de Pagos) also ships**: otherwise Tesorería would hold one interactive and one classic aging report (registry item `aging-enable-after-payable`).
- **Query.** `useReportQuery` with its `endpoint` option POSTs to `/sws/neo/<report id>` with `{ orgId, glId, currentDate, bPartnerId, column1..column4, showDetails: true }` (`agingRequestBody`). Documents are always requested so expanding a contact is instant. The view opens **already loaded at today's local date**, with no "Generar informe": every filter (date, contact, the four bracket limits) recomputes with a debounce and aborts the request still in flight. The answer is `response.data` = one row per contact (`bPartnerId, bPartner, current, days30 … days150plus, total, credits, net`, each with `docs[]`: `invoiceId, docNo, dateInvoiced` and the bucket amounts) plus `response.meta` (bracket limits, `showBucket2..4`, `lastBucketLabel`) from which the bracket column headers are built.
- **Defaults and reset.** Date = today; brackets = the contract defaults (30 / 60 / 90 / 120); no contact; every contact closed. An emptied bracket is not an error: the field shows its default as placeholder and `agingQueryParams` sends that default (request, exports and headers agree). Limits that are not strictly ascending (`agingBracketsError`, e.g. 90 / 30) show an inline message under Tramos, send no request (the last good answer stays on screen), disable the exports and emit no `report_filter_applied`. On a document row Crédito prints 0,00 and Neto the document's balance, as the classic report does. "Clear filters" goes back to exactly that. The hidden `orgId` / `glId` come from the session. The date (`currentDate`, persisted as `dateTo`) and the picked contact are kept in the URL like any picker; a bracket at its contract default is not written (open item `aging-cleared-bracket-not-in-url`).
- **Folding and table.** Each contact expands in place to its documents (own balance = sum of its buckets); expand all / collapse all included. Search (contact name or any document number, accent- and case-insensitive) and sort (contact by name, any amount by value) are client-side. The **footer is added up on the front** from the rows shown: the handler sends no totals.
- **Invoice link.** The document number opens the invoice in a **new tab** through `reportDocumentUrl({ docWindow, recordId: invoiceId })`; `docWindow` comes from the contract (see the workaround below).
- **Exports.** `ExportButtons` call `/api/reports/:id/render` with the **same params** as the query. `showDetails` is true when any contact is open (`agingExportShowDetails`), false otherwise. Limits, recorded as `aging-export-fold-not-exact`: it cannot print only the contacts the user opened (all documents print), and it ignores the search text and the client-side sort.
- **Contract keys.** `body: "aging"`; `dynamicLabel` on `currentDate` ("Hasta" / "Until", the classic viewer keeps "Fecha hasta"); a `detalle` section and a hidden `docWindow` parameter, both `dynamicOnly` (the classic viewer ignores them).
- **Telemetry.** `report_opened` (once, when the first request settles), `report_filter_applied` with the types of `AGING_FILTER_TYPES` (`dateTo` as `period`, `orgId` as `organization`, `bPartnerId` as `business_partner`), `report_group_toggled` (a contact expanded or collapsed) and `report_drilldown` (`type: 'document'`, outcome `error` when the pop-up was blocked). Today's default and "Clear filters" are **not** filters and emit nothing. A bracket change sends its request but no filter event: the KPI definition has no type for it yet, a Product decision (item `aging-bracket-filter-type-undefined`).
- **Access.** The handler authorizes the process (OBUIAPP grant) and, since ETP-6631, the organization: `403 { code: "ORG_ACCESS_DENIED" }` surfaces in the view as `errorCode: 'org_access_denied'`. Rule and details: `com.etendoerp.go` `docs/neo-headless.md` §8 item 7.
- **Shared style.** `PANEL_INPUT_CLASS = 'bg-card'` in `DynamicReportPanel.jsx`: the number inputs no longer look read-only. It is shared, so the Journal entry-number inputs change too.

### Workaround: `docWindow` and the endpoint (core follow-up)

The core report descriptor (`buildReportDescriptor`, pinned by `report-descriptor.test.js`) forwards `body`, `layout` and `parameters` but **not `neo` nor `docWindow`**. Until it does, `agingSource(report)` falls back to the endpoint `/sws/neo/<report id>` (how both aging contracts name it) with an empty `neo.body`, and the invoice window travels as the **hidden `dynamicOnly` parameter `docWindow`** whose `default` the view reads. Follow-up in `schema_forge_core`: forward `neo` and `docWindow` in the descriptor, then delete the hidden parameter (registry item `aging-descriptor-drops-neo-and-docwindow`). Until then a report whose NEO endpoint is not named after the report cannot reuse the view.

### Recipe: Antigüedad de Pagos (ETP-6632)

No new logic and no Java (`AgingPayableReportHandler` inherits the handler and the org check):

1. In `artifacts/aging-payable/report-contract.json` declare `"body": "aging"`, the `detalle` section (`dynamicOnly`), `dynamicLabel` on `currentDate` and a hidden `dynamicOnly` parameter `docWindow` with `"default": "purchase-invoice"`, as `aging-receivable` does.
2. In `dynamicReports.js` add `'aging-payable': TREASURY_AGING_REPORTS` to `REPORT_FLAG` and `'aging-payable': ['body', 'aging']` to `NEEDS_DESCRIPTOR`.
3. Add its tests to the flag switch of `ReportViewerPage.dynamicSwitch.vitest.jsx`, update `docs/generated-custom-windows/aging-payable.md`, then (and only then) the flag may be turned on.

Functional reference: `docs/generated-custom-windows/aging-receivable.md`.

## A report that is a balance at a date (ETP-6083)

The period engine has a second consumer, the Balance Sheet, which is read **at a date** instead of over a period. Nothing in the view or in core names the report: it opts in through contract keys, and a contract without them answers and renders exactly as before.

| Key | Where | Effect |
|-----|-------|--------|
| `balanceCheck: true` | contract top level (server-side, not in the descriptor) | `/query` answers `balance: { balanced, activo, pnPasivo, diff }` (`/render` does not ship it): one figure per root group in displayed sign, each side's TOTAL formula row when it has one, else the sum of its other top rows. `null` unless there are exactly two root groups, or when `showOnlyAccountsWithValue` hides a whole side. `DynamicReportBalance` shows it; it has two shapes (`debitCreditDiff` for the Trial Balance, `activo` for a sheet) |
| `listReportRoots: true` | contract top level (server-side) | core lists each report root as an indent-0 row (`listRoots`, `isReportRoot`), worth its formula TOTAL child when it has one; templates print no group band over such a row. The Balance's Masa fold (ETP-6083 QA CP-4). Without it a root is a container, never a row (Profit & Loss) |
| `result_onthefly` / `result_onthefly_ref` (tree) and `own_result` / `own_result_sly` / `own_result_prev` (period and split queries) | SQL columns on the income-summary node only | core adds `row.result` / `cells[i].result = { onTheFly, posted }` (`posted = amount - onTheFly`, displayed sign). A row that carries `result` opens `DynamicResultPanel` instead of the ledger |
| `dateTo.shortcuts: ['today','lastMonthEnd','lastQuarterEnd','lastFiscalYearEnd']` | `dateTo` parameter | the panel offers these end-date buttons instead of Mes / Trimestre / Año; the fiscal year comes from the org calendar (`dynamicDates.js` `endShortcutDate`) |
| `dateFrom.role: 'ledgerStart'` | `dateFrom` parameter | Desde never changes the amounts: the query always sends the start of the fiscal year of Hasta (no refetch on a Desde edit), and Desde only moves where the ledger drill starts, clamped to that year (`ledgerStartFor`) |
| `compareTo.compareModes: { sly, prev }` | `compareTo` parameter | `sameDateLastYear` / `previousFiscalYearClose`: each comparison is a **one-day range** (`comparedRanges(period, grain, rules)`); the panel and column headers name the date. Absent (P&L): the period-shaped comparisons |
| `compareDate.compareModes: ['previous-month','same-last-year','custom']` | `compareDate` parameter of a `tree: 'groups'` report (Stock) | the comparisons the panel offers and the URL accepts, in that order (`stockReport.js` `stockCompareModes`; the code can compute these three). Absent: none |
| `noFuture: true` | a `type: 'date'` parameter | core answers a 400 `FUTURE_DATE` for a day after tomorrow (a day of slack for a client ahead of the server clock); every declared `type: 'date'` parameter a request fills must be a real `yyyy-MM-dd` day or core answers 400 `INVALID_DATE` (`/query` and `/render`, `invalidDateParam`) |
| `dynamicLabel` | a parameter | the interactive panel and chips name the control with it (Stock: plural scope names; Tax: Desde / Hasta); the old viewer keeps `label`. The export's filter grid uses it too when the view's render body says `dynamicLabels: true` (core `filterAndTransformParams`, ETP-6618; the Tax view sends it, Stock does not yet, so Stock's export still prints the singular `label`) |
| `showInSummary: true` | a **hidden** parameter | a hidden control that is still something the report says about itself prints in the PDF/HTML filter grid like a visible filter. Stock: `compareDate`, driven by the compare select and never a field of its own (core `report-filters.js`) |
| `summaryLabel` | a parameter | the label the filter grid prints instead of `label` (`compareDate` prints "Comparado con") |
| `noneLabel` | a `groupBy` parameter | how the filter grid names the "no grouping" value (`none`): "Sin agrupar" instead of the raw `none` |
| `localeDates: true` | the contract | every date the export prints, headers and filter grid included, follows the language: `MM/DD/YYYY` in `en_US`, `DD/MM/YYYY` otherwise |
| `accessReportId` | the contract (a drill contract) | the report id the **access check** runs against instead of the contract's own id. See *Drill contracts inherit access* below |
| `maxIndent` | an `accountLevel` option | the fold cuts by the indent of the **listed** rows (`reportTree.js` `expansionForIndent`) instead of the E/C/D/S rank, so a tree can fold by its own shape (the Balance: Masa = 0, Grupo = 1, Epígrafe = 2) |
| `dynamicOnly` / `legacyOnly` | an `accountLevel` **option** (the parameter and section forms are described above) | `dynamicOnly`: hidden from the old viewer (`ReportViewerPage.jsx`); `legacyOnly`: hidden from the interactive view (`useContractReportConfig`) |
| `excludeFromSummary: true` | a **parameter** (section-level already existed, ETP-5128) | the control stays live in the viewer but is not printed in the PDF/HTML filter grid (core `report-filters.js`) |
| folded levels (no key, `visibleRows(..., { foldedSummary })`) | a report read at a date (`dateFrom.role: 'ledgerStart'`) | a closed row stands for its hidden accounts: it opens the ledger as a code range (`foldedRange`) only when no other leaf has a code inside it, and the 129 panel only when the row is made of result accounts alone; a mixed row drills the ledger with `amount - calculated`. Detail and limits: the Balance Sheet guide |

Ledger drill of such a report (`ledgerParams(..., { atDate: true })`): the ledger is asked with `openingEntryAmount=true`, so its signed closing balance equals the amount clicked (`ledgerSummary` `closingSigned`), and `DynamicDrillPanel` shows whether they match. The result panel opens the P&L through `RESULT_REPORT_ID` (`drillDown.js`), like the ledger and entry reports.

A report with this shape declares **no** `columns` parameter: Mes / Trimestre are not offered (columns by period on the Balance Sheet: ETP-6292). Its URL keys follow *Selections in the URL* unchanged (`orgId`, `dateFrom` + `dateTo`, `compare`, pickers). Report-specific behaviour: `docs/generated-custom-windows/balance-sheet.md`; core side: `schema_forge_core` `docs/report-query.md` → *Balance block and income-summary split (ETP-6083)* and *Export filter grid*.

## Selections in the URL (ETP-6239)

F5, a bookmark or a shared link restore what the panel had. Nothing in this mechanism names a report: `reportUrlState.js` derives what a report persists from its own definition (`report.parameters`, the contract's), so a report joining the engine gets it with no code.

| Key | Persisted when the report declares |
|-----|-----------------------------------|
| `orgId` | an `orgId` parameter |
| `dateFrom` + `dateTo` | both as `date` parameters (written and read as a pair) |
| each picker (`bPartnerId`, `productId`, …) | a visible `search` parameter on a selector the panel offers (`PICKER_SELECTORS`: contact, product, project, cost centre, account, so also `fromAccountId` / `toAccountId`); ids comma-joined |
| `columns` | a `columns` parameter (Mes / Trimestre; own marker since ETP-6084) |
| `compare` | `compareTo` (the comparison; the Trial Balance declares it without `columns`) |
| `splitBy` | `splitBy` |
| `groupBy` | a chart-tree report (`tree: 'chart'`) or the General Ledger (`body: 'ledger'`, ETP-6512) with a `groupBy` parameter; only its declared option values are restored (ETP-6084) |
| each visible option toggle (e.g. `openingEntryAmount`, `showOnlyAccountsWithValue`, `includeClosingEntries`, `includeZero`) | a chart-tree report or the General Ledger; written as `true`/`false` only when different from the parameter's default (`compareTo` excluded) |
| `compareMovements` | a chart-tree report with an `amountColumns` entry `compare: 'optional'`; written only when `true` |
| each visible multi `list` (e.g. `entryFamily`) | a visible `list` parameter with `multi: true`; option values comma-joined, unknown values dropped on restore (ETP-6513) |
| each visible `number` (e.g. `fromEntryNo`, `toEntryNo`) | a visible `number` parameter; 1 to 9 digits, anything else dropped on restore (ETP-6513) |

`reportUrlKeys(report)` returns the keys a report owns; it is what a write clears and what the restore reads. Add a key by declaring the parameter, not by editing the helper.

- **Only what differs from the default is written.** An untouched period stays out of the URL, so tomorrow it still opens on its default. A clean `/report-viewer?report=<id>` opens the defaults. A shortcut range (e.g. "Mes a la fecha") is stored as literal dates, so after a day it is no longer "to date".
- **Replace, through the router.** Every change calls the router's `setSearchParams(next, { replace: true })` (the page hands the view `search` and `onSearchChange`; on its own the view uses `history.replaceState`), so filter tweaks do not fill the back history and the router never disagrees with the address bar. While the defaults reload (an org change) nothing is written, or the not-yet-known defaults would be frozen into the URL.
- **Scope.** The keys belong to the report: `ReportViewerPage` keeps only `category` when leaving a report and starts a picked report with only `category` + `report`, so nothing leaks to the catalog or to another report. Not persisted: the account level and folded rows, the Journal's search, sort and open entries, the General Ledger's search, sort and open accounts, the drill-down panel, the panel-collapsed flag (its own per-user storage, see *Base layout*).
- **The URL is user input.** Dates must be real `yyyy-MM-dd` days (date-only utilities), in order (a half or reversed period is ignored whole); enums are checked against their allowed values (`total` is never restored); ids are `[A-Za-z0-9_-]` strings (64 characters, 100 per list). An invalid value is ignored and its default stays. A restored `orgId` must be in the list the org picker offers (the role's orgs without `0` / `*`), otherwise it is ignored and the default org is used.
- **Names are not in the URL.** `_display_*` is neither written nor read (it would be unchecked text shown as a label and printed in the export header). A picker restored from ids resolves exactly those ids with one `GET /sws/report-selectors/<bpartner|product>?ids=a,b` lookup (`useRestoredPickerNames`), so it works beyond the selector's first page. The endpoint ignores `q`/paging/`isactive` in that mode, caps at 100 and keeps the client/role scoping (com.etendoerp.go `docs/neo-headless.md` §4.18; the dev engine mirrors it in `vite-plugins/report-api.js`). Names travel as an array (`_names_*`), so a name containing a comma stays one chip; `_display_*` is only the joined text (`', '`) for the export header. The same lookup writes `_items_*` (`{ id, name, active? }`), which the picker reads only to mark a restored inactive row; it never reaches the URL, the query or the export. The query never waits for the lookup.
- **Stale ids.** An id the lookup answers without (deleted, out of the role's reach) is dropped from the selection and the URL, but only when at least one other id resolves. Nothing is dropped when: the lookup fails; the answer holds an id nobody asked for (a backend without `ids` answers its first page: the answer is not an `ids` answer, so it is ignored whole); or no id resolves at all. The rule is that a report is never silently widened by a restore. A deactivated contact or product still resolves. A URL id that passes the format check but is not a valid record id (the endpoint only accepts hex and hyphens) resolves to nothing and is treated as stale.
- **A filter holds at most 100 items** (`MAX_PICKER_IDS`, mirroring the endpoint's `MAX_IDS`): the picker disables the 101st checkbox and shows a hint (`dynamicReportMaxItems`, a live region that is always mounted so the announcement is read), and a URL with more keeps the first 100 distinct ids.
- **The panel offers what the URL persists.** Columnas/Comparar need `compareTo` and Dividir needs `splitBy` in the contract (`reportOffers`, shared by the panel and `urlStateSpec`); without them the controls are not shown and the link's values are ignored.
- **Restore.** The state is read when the view mounts, before the first query: one request, not the defaults and then a second. It emits no `report_filter_applied`. Restoring Mes / Trimestre hides the panel silently for the session (`panel.setCollapsed(true, { persist: false })`): no `report_panel_toggled` event and no focus move.
- **Old viewer.** Flag off, the old viewer keeps reading deep links (`?report=X&dateFrom=...`) from the query string, unchanged.

## Columns by period: how many are shown (ETP-6239)

The panel's *Columnas* (Total / Mes / Trimestre) shows the last **12 months or 8 quarters** plus the Total without a comparison, and the last **6 months or 4 quarters** with one (a comparison takes four columns per period). The numbers are core's `SCREEN_PERIODS` (`report-periods.js`), read through `periodLimit` in `reportColumns.js`. The query always asks for the larger set, so toggling the comparison trims or restores columns with **no request**; the PDF requests the set of its own mode and splits it into balanced pages of at most 7 groups. Under each *Comparado* header the table, the PDF and the Excel/CSV header cell say what it is compared against (`Comparado (ene 25)`; the Total group names the compared range). Details per report: `docs/generated-custom-windows/profit-loss.md` -> *Columns by period*.

## Horizontal scroll (ETP-6239)

A wide table scrolls inside its own box, so a tall one would push that scrollbar below the fold. `StickyHScroll` wraps the table and adds a proxy scrollbar after it: `sticky bottom-0`, `print:hidden`, `aria-hidden`, rendered only when the table overflows (measured with a `ResizeObserver`), and kept in step with the box in both directions through `registerLinesScroller` (`linesScrollSync`). While the proxy shows, the box's own bar is hidden (`scrollbarWidth: none`); keyboard, trackpad and shift-wheel still scroll the box. Known limit: macOS overlay scrollbars may hide the proxy while idle.

## The Stock report on the engine (ETP-6417)

`inventory-stock-report` is the first **grouped listing** on the engine: units and value per warehouse x product, at a date, grouped on screen by the user. It is neither an account tree nor a period tree, so it has its own contract shape (`tree: 'groups'`), its own core builder (`report-groups.js`, see `docs/report-query.md` in `schema_forge_core`) and its own view components (`DynamicStockView`, `DynamicStockPanel`, `DynamicStockTable`, `DynamicStockKpis`, `DynamicStockDrillPanel`; the pure helpers are in `stockReport.js`). Flag: `dynamic-reports`, the same as P&L (turning it on shows the dynamic Stock report to everyone who already has the dynamic P&L).

The contract keeps `source: "neo"` and its endpoint: the classic viewer and the MCP tool still read `InventoryStockReportHandler` and see the report as before. The interactive view reads the new `sql.query` of the same contract. The two **differ on purpose** (stock at a date vs current stock, org scope, zero-stock counting, cost at a date); the divergence is declared in `modules/com.etendoerp.go/docs/neo-headless.md` §4.12.9.

### `tree: 'groups'` and its answer

`sql.query` returns **leaf rows**, one per warehouse x product, and core builds the groups for the `groupBy` / `thenBy` the screen sends (`warehouse`, `category`, `product`, `none`). Nothing about the grouping is in the SQL, so changing it never refetches the data of a different query.

Leaf columns the contract's SQL must return: `warehouse_id, warehouse_name, category_id, category_name, product_id, product_value, product_name, uom, qty, unit_cost, value`; with a comparison also `qty_ref, unit_cost_ref, value_ref`; plus the two optional columns below. `value` and `unit_cost` are null for a product with no cost.

| Column | Meaning |
|---|---|
| `in_report` | `false` marks a zero-stock leaf the request leaves out of the table (`includeZeroStock` off). Core keeps it out of the tree and the totals and counts it **only** in the KPIs ("Productos sin stock", "de N"), so the count needs no second request. Its cost is not computed. Absent = in the report |
| `currency` | ISO code of the stock value (`ad_client.c_currency_id`); it travels as `kpis.currency` and the KPI formats with it |

`/query` answers:

```json
{
  "kind": "tree", "shape": "groups",
  "groupBy": "warehouse", "thenBy": "category", "compare": true,
  "rows": [
    { "node_id": "warehouse:W1", "parentId": null, "indent": 0, "type": "group", "name": "Main warehouse",
      "childCount": 3, "qty": 120, "value": 5400, "qty_ref": 100, "value_ref": 5000,
      "qtyVariation": 20, "qtyVariationPct": 20, "valueVariation": 400, "valueVariationPct": 8, "soldOut": false },
    { "node_id": "warehouse:W1|item:W1:P7", "parentId": "warehouse:W1", "indent": 1, "type": "item",
      "name": "Widget", "product_value": "WID-1", "uom": "Unit", "qty": 0, "unit_cost": 12.5, "value": 0, "qty_ref": 8, "soldOut": true }
  ],
  "totals": { "qty": 120, "value": 5400, "itemCount": 31 },
  "kpis": { "stockValue": 5400, "units": 120, "productCount": 40, "productsWithStock": 31, "productsWithoutStock": 9,
            "productsWithStockRef": 29, "soldOutCount": 2, "currency": "EUR" }
}
```

- A group carries the sums and `childCount`; **unit cost only on items** (it is not additive). Grouped by category alone, core merges the leaves of one product across warehouses into one item (units and value summed, cost = value / units, no warehouse of its own: the drill then uses the Almacenes filter). Any other grouping keeps one item per warehouse x product; "Sin agrupar" items carry `showWarehouse` and read "Producto · Almacén".
- **KPIs** (`kpis`): a product counts once, summed over its warehouses. **With stock** = quantity different from zero (a negative stock is stock: the table lists it). **Without stock** = exactly zero. **Sold out** (`soldOut`, `soldOutCount`, the "Agotado" badge) = compared quantity greater than zero **and** current quantity exactly zero; a negative stock now is not sold out, it shows as an ordinary change. The KPI definition for telemetry is still open (D4, see *Debt* below).
- Variations: `...Variation` is current minus compared, `...VariationPct` is against the absolute compared value and is null when the base is nil (the screen then reads "nuevo" if there is a figure now). The row cap does not apply: a cap would drop leaves, only the statement timeout bounds the query.

### Contract keys that drive the panel

The panel is built from the contract, not from the report id (same rule as `dateTo.shortcuts`):

| Key | Where | Effect |
|---|---|---|
| `tree: 'groups'` | contract | shape above; offers the grouping selects, the zero-stock toggle and `measure` |
| `compareDate.compareModes` | `compareDate` | the comparisons offered, in order: `previous-month` (close of the previous month), `same-last-year` (same date last year, 29/02 becomes 28/02) and `custom` ("Otra fecha", default end of the previous month, never after the stock date: it is clamped with a hint). The compared **value** uses the cost at the compared date |
| `noFuture: true` | `dateTo`, `compareDate` | no future dates in the picker, the URL or the request (core answers `FUTURE_DATE`) |
| `shortcuts` | `dateTo` | Hoy / Fin mes ant. / Fin trim. ant. / Fin año ant. |
| `measure` | select | `both` / `units` / `value`; the sort moves to the visible measure when the chosen one hides it; the same state drives the exports |
| `thenBy` | select | second level, always visible with "Nada"; ignored when equal to the first |
| `dynamicLabel` | scope parameters | plural names in the panel and chips (Almacenes, Categorías, Productos) |
| `noneLabel` | `groupBy` | "Sin agrupar" in the PDF filter grid |
| `showInSummary` / `summaryLabel` / `localeDates` | `compareDate`, contract | the export prints "Comparado con dd/mm/yyyy" and every date in the language's order |

The product picker is scoped to the selected categories (`categoryIds` on the selectors endpoint; products already picked outside the new categories are pruned, silently: debt item below). The Reset button ("Limpiar filtros") and the defaults emit no `report_filter_applied`.

### Exports

`/render` takes the groups path when the view sends `expandedNodeIds` or `visibleNodeIds` (any other request, the classic viewer's included, keeps the NEO path). It reads the contract's SQL, so the export equals the screen, and uses its own template set (`template-groups.hbs`, `template-groups-excel.hbs`, `template-groups-csv.hbs`), not the report's NEO-row templates.

- **PDF** reads like the screen: filter grid, the **KPI strip**, the collapsed or expanded groups the user sees, the compared date in the header, average cost dropped when comparing, "nuevo" / arrows for the variations (no arrow at 0,0 %), and the **valuation note** under the table.
- **CSV and XLSX** export the **visible state**, as the Profit & Loss export does: columns `Grupo, Profundidad, Tipo, Código, Nombre`, then the stock columns following `measure` (and the compared columns, with their dates in the header, when comparing), one line per row on screen (a collapsed group contributes only its subtotal), and a last Total line. Numbers are machine format (dot decimal), Var. % as in the Profit & Loss export (`round2`, two decimals at most), empty where there is no base. Every CSV text cell, comparison headers included, goes through `csvField` (CWE-1236).

### Drill contracts

Both are SQL contracts consumed by `/query` (no new endpoint type) and governed by the Stock report's access (`accessReportId`).

| Contract | Answer | Used for |
|---|---|---|
| `inventory-stock-movements` | `kind: 'rows'` + `openingRows` | the movements of a product (and warehouse) between the compare date, or 1 Jan of the stock date's year, and the stock date: opening balance, in/out, running balance, unit cost, document type, document number, business partner, and the source (`sourceTable`, `docId`). Newest first, the whole row opens the document |
| `inventory-stock-document` | `kind: 'rows'` | every line of the source document of a movement: status, partner, warehouses, the first related invoice and whether the document has accounting entries. `sourceTable` is one of `M_InOut`, `M_Movement`, `M_Inventory`, `M_Internal_Consumption`. A production (`M_Production`) has no document contract yet: the drill shows the movement's own line |

The drill reads Stock > product - warehouse > document; the last step offers "Abrir en Etendo" for the window of the source.

### Drill contracts inherit access (`accessReportId`)

A drill contract is not a report the Informes access catalog lists, so checked by its own id it would pass as "a report open by design": a role without access to the Stock report could read stock movements. A contract may therefore declare `"accessReportId": "<report id>"`; core runs `assertReportAccess` against that id for `/query` and `/render` (`reportAccessId` in `report-query.js`). Without the key, or with an unreadable contract, the requested id is used. This is a **security rule for every drill contract**: declare it on any new one. Release note: publish and bump `schema_forge_core` **before** the artifacts and the SPA reach an environment; with an older core `accessReportId` is ignored (drill contracts readable without Stock access) and the dynamic view breaks.

### Debt and open points

Recorded under the `dynamic-reports` flag in `flags-registry.json` (proposed, not accepted): D4 KPI definition pending with QA; the MCP / Java handler has no date; the dev SPA's selector twin must be kept in sync by hand; `make sync-report-helpers-check` is broken; the production-document drill is untested (no data); BUG-13 silent pruning of products; the environment picker lists orgs the role cannot enter (out of scope). Telemetry: `docs/ops/app-shell-observability.md`.

## Controls and visual components (ETP-6594)

The panels, views, drills and KPIs are built only from the SPA's shared components; there is no report-local control styling. Nothing here changes data, queries, URL state or exports.

| Piece | Where | What to know |
|---|---|---|
| `ReportSelect` | `reports/dynamic/ReportSelect.jsx` | Every select of a report (panel, Journal/Ledger sort, stock drill type). The shared Radix `ui/select`: `options=[{value,label}]`, `onChange(value)`. An empty value travels as `__empty__` (Radix refuses `''`) and comes back as `''`. Test ids: the trigger is `testId` and carries `data-value` (the current value, locale-free); each option is `<testId>-option-<value>` (`__empty__` for the empty one). The list is `z-[60]`, so it opens above the drill `Sheet`. E2E picks with `chooseReportOption`; vitest mocks `@/components/ui/select` with `src/test/nativeSelectMock.jsx` |
| Labels | `forms/fields.jsx` `Field` | Every control sits in a `Field` whose `htmlFor` points at the control's `id` (`DynamicReportPanel__field-<name>`, `DynamicStockPanel__field-<name>`), so the label names it. Section titles are `text-sm font-semibold` |
| Pressed-button groups | `contract-ui/SegmentedTabs.jsx` | Period shortcuts (`toggle fill`), end-date shortcuts (`toggle columns={2}`, a shortcut with no date is `disabled`) and the stock level (`toggle fill`, item `ariaLabel` "Nivel N"). `toggle` puts `aria-pressed` on each button; `active=-1` = none pressed |
| Checkboxes | core `ui/checkbox` | The text is the Checkbox's children (clickable, it names the input); the test id sits on its `<label>`. Applies to list filters, option toggles, "compare movements", "include zero stock", the popup rows and the legacy boolean parameter card |
| `PopupMultiSelector` | `reports/PopupMultiSelector.jsx` | `ui/dialog` with the core close X; `Input`; `Cancelar` / `Aceptar`; each row is one Checkbox label (one toggle per click); chips are core `Tag`s whose X is labelled `dynamicReportRemoveFilter`. Its contract (`onChange(ids, names, list)`, `maxItems`, `extraQuery`) and its four test ids are unchanged. Optional `paged` (ETP-6618, default off; the panel passes `picker.paged`, set by the Tax view on `tax` / `tax-category`): the list asks `limit=20&offset=N` and loads the next page when its end scrolls into view (`IntersectionObserver` on the list's own scroll box) while the servlet answers `hasMore`; a new search or reopen restarts from the first page, a page never repeats an id already listed, and a failed page shows `searchPopupError` with `retry`. Off, the request and the list are the server's first page, as before |
| KPIs | `ReportKpiCard.jsx` | One card on `ui/card` for the P&L and the Stock KPIs: label, optional info tooltip (`<testId>Info`), value (`<testId>Value`), a footer; a negative result reads its value in red (no coloured edge bar). Trend / delta pills are core `Tag` (`green` good news, `red` bad, `neutral` otherwise) |
| Badges | core `Tag` / `StatusTag` | Movement kind (in `green`, out `red`, transfer `blue`, inventory `yellow`), "Agotado" (`yellow`), "Sin stock" (`neutral`), related documents (`neutral`). The source document's status is a `StatusTag` toned from `status_code` (a voided document reads red; it used to be always green) |
| Tables | `reportChrome.jsx` `REPORT_TABLE` | The tree tables (P&L/Balance, Stock, Journal, Ledger) keep their own `<table>` (sticky first column, `StickyHScroll`) and share the header, row, cell, caret and link classes; the drill tables use the `ui/table` primitives |
| Errors | `reportChrome.jsx` `ReportError` | A query error is the shared `InfoBanner` (`danger`, `role="alert"`, not dismissible); the Journal's unbalanced warning is `warning` / `role="status"`. A partial-result note stays a muted line. The error inside a tree-table row stays inline text |
| Icon buttons | `reportChrome.jsx` `ReportIconButton` | Ghost icon `Button` with a tooltip (panel collapse / expand); its `label` is the accessible name |
| Drill path | `DynamicDrillPanel.jsx` `DrillCrumbs` | One breadcrumb for both drill panels; `prefix` names the test ids (`DynamicDrillPanel__crumb-*`, `DynamicStockDrill__crumb-*`) |

