# Journal Entries

## Intent
Let finance users print the full journal book for a date range — every accounting entry grouped by entry id with its date, document type, accounts, and debit/credit amounts — for reconciliation, audit, and statutory filing.

## What this report should allow
- Browse the report from the Finance / Reports menu listed as **Diario de asientos** (es) / **Journal Entries** (en).
- Filter by date range, organization, accounting schema, account range (from/to), business partner, product, and project.
- Render the report inline as HTML preview and download it as PDF, XLSX, or CSV in landscape orientation.
- Group rows by `fact_acct_group_id` (one group = one accounting entry). The entry number (ETP-6513) is one sequence per client + accounting schema + fiscal year, over every entry with a non-zero line, ordered by date then entry id, and computed before any filter (organization included): the same entry keeps its number whatever is filtered, and a drill with no dates still numbers within the entry's fiscal year. It lives in the `entry_numbers` CTE (`MATERIALIZED`, bounded by the fiscal years of the matched entries), delimited by `/* entry-number:begin */` … `/* entry-number:end */` so the General Ledger (ETP-6512) can reuse it unchanged. Without `MATERIALIZED`, the entry-range filter took 4–9 s.
- For each group show the entry date, document type label, and the journal lines with account number, account name, debit, and credit amounts. When the posting carries no `c_doctype_id`, the document base type is derived from the source table (`M_Inventory` → `MMI`, `M_MatchInv` → `MXI`, `FIN_FinAcc_Transaction` → `FAT`, `A_Amortization` → `AMZ`, `M_Movement` → `MMM`, `M_Internal_Consumption` → `MIC`) so the label still resolves from `ad_ref_list`. Since ETP-6512, a posting still without a label takes, in this order: its entry type when it is not a regular one (FactAcctType list, translated: **Asiento de apertura / de regularización / de cierre**, **Reparto de reservas**), then the translated name of the source table's window (e.g. `M_Production` → **Producción LDM**, landed costs → **Landed Cost**, as Etendo translates it). Only a table with no window falls back to the literal `Journal`.
- Link each entry number to its source document: the `doc_window` CASE maps the source table to the window slug (e.g. `M_Movement` → `/goods-movements`, `M_Internal_Consumption` → `/internal-consumption`, ETP-5273; `GL_Journal` → `/manual-journals`, which was `/simple-g-l-journal` until ETP-5720 — changed here and in `JournalEntriesReportHandler`). A table with no mapping renders the entry number as plain text.
- Relabel document types whose Etendo wording does not fit a report row through `DOC_TYPE_LABEL_OVERRIDES` (`schema_forge_core/cli/src/report-i18n.js`, applied by the `translateDocType` helper) — e.g. `MMM` shows **Movimiento entre almacenes** / **Goods Movement** and `MIC` shows **Consumo interno** / **Internal Consumption** (ETP-5273). This relabel is SPA-only; the MCP tool returns the `ad_ref_list` name.
- Filter `factaccttype` to `C, N, O, R, D` (the entry-producing fact types) and drop rows where both debit and credit sum to zero.

## Interaction model
- Route: `/report-viewer?report=report-journal-entries`.
- No ← back button in the TopBar breadcrumb (ETP-5519, shared by every report in `ReportViewerPage.jsx`); the in-page **Cancelar** button (`action-cancel`) returns to the report catalog.
- Visibility: Finance / Reports menu, category `finance`.
- Implementation type: contract-driven SQL report served by the `report-api` Vite plugin in dev and by the static manifest in production.
- Layout: grouped listing (`type: grouped-listing`) in landscape orientation.

## Interactive view (flag `dynamic-reports`, ETP-6513)

With the flag on, the report opens `DynamicJournalView` (contract `body: "entries"`) instead of the classic viewer:

- **Live filters.** Each change runs one query; no **Run Report** button. Two extra filters exist only in this view (`dynamicOnly`): **Tipo** (`entryFamily`, checkboxes: invoices, goods, receipts, payments, bank, amortizations, manual, stock, opening, closing, other) and **Desde / Hasta el asiento** (`fromEntryNo` / `toEntryNo`). The family is derived in SQL (`jf` CTE) from the document base type and, for postings without a document type, from the source table (`M_LANDEDCOST`, `M_LC_COST`, `M_PRODUCTION`, `M_COSTADJUSTMENT` → stock). They replace the five `show*Entries` toggles, which stay at their defaults (true) in this view. Every filter is kept in the URL.
- **List.** One row per entry: number, date, document type and number, contact, description, debit and credit. A row expands in place to its lines; **Expandir todo / Contraer todo** fold all. Search (number, document type as shown, document number, contact, description, amount; on screen only, no new request, not kept in the URL), sort (date or entry number, ascending or descending; entry number orders by fiscal year, then number, because the number restarts every fiscal year, ETP-6513 CP-36; the groups follow the sort direction) and grouping (**Agrupación**: none, day, month, type) with subtotals. 100 entries are shown, then **Mostrar más**. The footer totals debit and credit of the lines shown. An entry is **Descuadrado** only when the whole entry (all its lines) does not balance: the SQL returns `entry_balanced` per row, computed over every line of the entry (CTE `entry_balance`, no line or org filter), and a warning counts those entries. A line filter (account range, contact, product, project, cost center, a child organization) shows only the matching lines, so the footer need not balance; when any entry is shown in part (`entry_partial`), a muted note says so (`journalPartialNote`) instead of a false *Descuadrado* (ETP-6513 CP-12). The PDF follows the same flag; it prints no note.
- **Drill.** The entry number opens the side panel at that entry; a line's account opens its ledger in the same panel (crumbs report › entry › account).
- **Controls.** The filters, sort and grouping use the SPA's shared components (select, checkbox, segmented shortcuts; ETP-6594), see `docs/dynamic-reports.md` → *Controls and visual components*.
- **Export.** PDF / Excel / CSV print what is on screen: the same grouping, sort, searched entries, and open entries with their lines (closed ones as one total row in Excel / CSV).
- **Description (ETP-6722).** An entry's description drops Etendo's automatic prefix (`DocNo # Contact # Line`) and keeps only the text the user wrote (a bank transaction line, ` # Contact (payment description)`, keeps its payment description), the same rule as the General Ledger (contract SQL and the MCP twin `JournalEntriesReportHandler.FACT_DESCRIPTION_SQL`). Excel amounts are `#,##0.00` cells and the sheet is named after the report.
- **Document type label.** The screen uses core `docTypeLabel`, so it reads exactly as the exports (e.g. **Factura de Venta**, not the raw `AR factura`). The drill panel's entry step uses it too (ETP-6512).

## Reactive behavior and dependencies
- The report does not auto-render — the user must press **Run Report** after picking parameters.
- `acctSchemaId` (General Ledger) is required and lives in the primary section. `orgId` is required but hidden and defaulted from the session organization. A parent organization includes its child organizations (`ad_isorgincluded`, ETP-6080), as in Profit & Loss and Classic, so an entry list opened from a parent-org row adds up to the amount clicked. The General Ledger (`report-general-ledger`, main and opening-balance queries) applies the same rule. Both resolve the tree once over `ad_org` (`fa.ad_org_id IN (SELECT o.ad_org_id FROM ad_org o WHERE … ad_isorgincluded(o.ad_org_id, '__ORGID__', '__CLIENT_ID__') <> -1)`), not once per `fact_acct` line: same rows, 3–5× faster with an org set.
- `dateFrom` defaults to the first day of the previous month (`__FIRST_OF_PREV_MONTH__`); `dateTo` defaults to today (`__TODAY__`). Both are optional — empty strings short-circuit the SQL guard for that bound.
- Optional refinement filters live in two sidebar sections: `filters` (account range) and `dimensions` (business partner, product, project, all multi-select via `popup` selector). The product picker uses the `product-all` selector (any active product of the role's organizations, services included), not `product`, which only lists products with stock (ETP-6080).
- Rows are sorted by `dateacct`, `fact_acct_group_id`, a debit/credit priority (`dc_priority` — debit lines before credit lines, matching standard accounting presentation), and the minimum `seqno` within the group as the final tiebreak (ETP-5376 follow-up: the `dc_priority` CASE expression existed in the `je` CTE's `GROUP BY` since the report's creation but was never projected or referenced in the outer `ORDER BY`, so it had no effect until this fix).

## Performance (ETP-6147)
- The `entry_numbers` CTE (the `entry-number` fragment, byte-identical in the General Ledger and Journal Entries contracts) is bounded by the report's accounting schema and by the date range of the fiscal years involved (`fa.c_acctschema_id = '__ACCTSCHEMAID__' AND fa.dateacct BETWEEN min(startdate) AND max(enddate)` of those years). The rows are the same:
  - numbers are partitioned and joined back by schema;
  - the date bound only drops lines dated outside their own period's year (0 on production and locally).
  Before, it read the whole `fact_acct` of every tenant (a Seq Scan).
- It only pays with the `fact_acct (c_acctschema_id, dateacct)` index (`EM_ETGO_FACT_SCHEMA_DATE_IDX`, `com.etendoerp.go`): without it the bound falls back to the date index and can be slower. Ship both together.
- Known follow-up (tenant **volume**, not count; ETP-6601): the interactive view fetches every line of the period with no cap on each parameter change and folds it in the browser. That is linear in the tenant's own lines (≈100 ms at 1.3k lines/year). Server-side folding is the fix, to revisit past ~10k lines/year.

## Gap assessment
- The report keeps `Journal Entries` as the English title — the IFRS/accounting standard equivalent is also "General Journal" but the contract uses the shorter form already used in the codebase.
- The literal `Journal` fallback remains only for a posting with no document type, no table-based mapping, a regular entry type and a source table with no window; none exists in the local databases (ETP-6512). The MCP tool keeps its own fallback (`JournalEntriesReportHandler` is not changed).
- The Java handler (`JournalEntriesReportHandler`, used by the MCP tool) is a hand-kept copy of this contract's SQL; no test enforces parity, so a mapping change must be applied to both. Since ETP-6513 they diverge on purpose: the MCP tool keeps the old per-date entry number, has no family or entry-range filter, and returns no `entry_balanced` / `entry_partial` (it has no balance concept).
- Multi-currency display is not part of the current contract; debit and credit are shown in the accounting schema's base currency only.

## Manual verification
1. Open the Reports list under Finanzas / Informes and confirm the card shows **Diario de asientos** in Spanish locale and **Journal Entries** in English locale.
2. Click the card and confirm the report viewer header shows the same localized title.
3. Pick General Ledger, leave the rest on defaults, and run the report.
4. Confirm rows are grouped by entry, with the entry header showing the date and document type, and the lines listing account number, name, debit, and credit.
5. Apply a date range that includes activity from multiple document types and confirm the document type label changes per group.
6. Apply a business partner / product / project multi-select filter and confirm the lines narrow to entries that touch those dimensions.
7. Download the report as PDF, XLSX, and CSV; confirm the landscape layout renders correctly in all three formats.
8. With `dynamic-reports` on: the list loads on open (no **Run Report**); expand one entry and **Expandir todo**; group by month (one band per month with subtotals); tick a **Tipo** and confirm the URL keeps it after a reload; search a document type as shown (e.g. **Factura de Compra**) and confirm only those entries remain.
9. Click an entry number: the side panel opens at the entry; click a line account: its ledger opens in the panel, and the entry crumb goes back.
10. Export PDF / Excel / CSV with a search, a grouping and one entry open: the file has only the searched entries, the same grouping and order, and lines only for the open entry.
11. With `dynamic-reports` on, set **Desde / A la cuenta** to one account (e.g. 43000000): no entry shows **Descuadrado**, no warning appears, the footer debit and credit differ and the muted note *Se muestran solo las líneas que cumplen el filtro…* shows. Repeat with a **Contacto** whose payments have a bank line without contact, and with a child organization holding part of a multi-organization manual journal. Without filters: no note, no warning. The PDF prints no false *Descuadrado* either.

## Automated evidence
- `artifacts/report-journal-entries/report-contract.json` declares the report id, SQL, parameters, columns, groups, and outputs (PDF / XLSX / CSV / HTML). The localized title is `{ en_US: "Journal Entries", es_ES: "Diario de asientos" }`.
- `artifacts/report-journal-entries/template.hbs` and `artifacts/report-journal-entries/helpers.js` define the Handlebars rendering and amount-formatting helpers.
- `artifacts/report-journal-entries/mock-data.json` provides offline preview data for dev mode (`VITE_MOCK=true`).
- `tools/app-shell/src/pages/ReportViewerPage.jsx` (`ReportList` + `ReportCard`) renders the localized title for both list and detail views via `report.title?.[locale]`.
- `tools/app-shell/vite-plugins/report-api.js` `listReports()` reads `report-contract.json` at request time, so title changes appear after a browser refresh without rebuilding.
- Interactive view (ETP-6513): `tools/app-shell/src/components/reports/dynamic/__tests__/DynamicJournalView.vitest.jsx` (list, fold, grouping, search, sort, paging, filters, export params, drill), `tools/app-shell/test/report-journal-entries-interactive-export.test.js` (the `meta.journal` branch of the three templates, legacy output unchanged), `tools/app-shell/test/report-journal-entries-doc-link.test.js` (the `entry-number` fragment markers), `e2e/tests/flows/accounting/dynamic-journal-entries.mocked.spec.js` (flag-on flow; needs the server started with the flag), and core `cli/test/report-grouping.test.js` / `report-i18n.test.js` (`buildRenderJournal`, `docTypeLabel`). Whole-entry balance (CP-12): `tools/app-shell/test/report-journal-entries-debit-credit-order.test.js` (the `entry_balance` CTE carries no line, org or schema filter; both flags reach the outer SELECT), `DynamicJournalView.vitest.jsx` (tag, warning and partial note follow the flags) and core `report-grouping.test.js` (`toJournalEntries` takes the flags, falls back to the line sums without them). A truly unbalanced entry cannot be posted from the app, so the SQL was also checked by hand against a session TEMP copy of `fact_acct` with one hidden line altered (nothing written): only that entry is flagged, with and without the account filter.
- `cli/src/generate-reports-manifest.js` mirrors the same listing logic for the production static manifest at `tools/app-shell/dist/api/reports`.

## Template links and the CSP (ETP-6558)

The classic report preview renders in an iframe that inherits the app CSP. The template declares document links with `data-report-action` and kebab-case payload attributes. `tools/app-shell/src/components/reports/reportActionBridge.js` relays the click to the report viewer.
