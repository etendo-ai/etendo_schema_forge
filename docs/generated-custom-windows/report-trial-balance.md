# Trial Balance

## Intent
One row per account with opening balance, period debit, period credit and closing balance, so accountants can check that the books balance and inspect activity before issuing financial statements. Since ETP-6084 the report also runs on the dynamic report engine (flag `dynamic-balance-reports` since ETP-6083, shared with the Balance Sheet; it was `dynamic-reports` until then), where the user explores it without re-running: level, folding, grouping by dimension, comparison and drill-down.

## What this report should allow
- Browse it from Finance / Reports as **Balance de sumas y saldos** (es) / **Trial Balance** (en).
- Download PDF, XLSX or CSV from either viewer.
- Two viewers, same contract (`artifacts/report-trial-balance/report-contract.json`):

| | Old viewer (flag `dynamic-balance-reports` off) | Dynamic view (flag on, `DYNAMIC_REPORT_IDS`) |
|---|---|---|
| Route | `/report-viewer?report=report-trial-balance` | same route; `ReportViewerPage` switches on the flag |
| Run | press **Run Report** | renders on open, re-queries on every change |
| Query | `sql.query` (flat or grouped) | `sql.treeQuery` + `sql.periodQuery` (`tree: 'chart'`) |
| Output | HTML iframe from `template.hbs` | native table; exports render the same templates |

`sql.query` is untouched: it feeds the old viewer, its `/render`, and the MCP twin (`TrialBalanceReportHandler.java`).

## Parameters
| Parameter | Notes |
|---|---|
| `dateFrom`, `dateTo` | required; defaults first day of previous month / today |
| `orgId`, `acctSchemaId` | required, hidden, defaulted from the session |
| `fromAccountId`, `toAccountId` | account range (by `ev.value`), depends on `acctSchemaId` |
| `bPartnerId`, `productId`, `projectId`, `costCenterId` | multi-select dimension filters (product uses `product-all`, ETP-6080) |
| `accountLevel` | `C` / `D` / `E` / `S`, default `S` (initial level) |
| `groupBy` | dimension grouping: contact, product, project, cost centre |
| `openingEntryAmount` | "Opening Entry Amount to Initial Balance", default on |
| `includeClosingEntries` | "Include opening, regularization and closing entries", default off (ETP-6065) |
| `showOnlyAccountsWithValue` | default on; off also lists accounts with postings up to `dateTo` but all-zero amounts |
| `columns` | hidden; offers *Columnas* Total / Mes / Trimestre (see below) |
| `compareTo` | comparison marker (see below) |
| `expandedNodeIds` | hidden; its presence on `/render` selects the tree shape |

Selections (org, period, pickers, `groupBy`, the toggles, `compareMovements`) persist in the URL, see `docs/dynamic-reports.md`.

## Dynamic view behaviour
- **Data time and Refresh (ETP-6601).** The title row shows when the data was read, with a **Refresh** button. Going back to filters already seen sends no request. See [Dynamic reports → Answers kept while the report is open](../dynamic-reports.md#answers-kept-while-the-report-is-open-etp-6601).
- **Level and fold.** The account level is the initial fold. The tree is mixed (local charts have E>E, E>D, E>S, C>C, C>S, D>D), so at the chosen level nested same-level nodes are shown and their other children folded. A leaf with no ancestor at the chosen level is still shown and counted in the totals.
- **Grouping / dimensions.** With `groupBy`, each subaccount (S leaf) gets one child row per dimension value (empty value = "none"), starting expanded. Order is account then dimension. A row with no dimension value is not drillable.
- **Comparison.** `compareTo` offers current vs same period last year / previous period. **Closing** is always compared. Debit and credit are compared only with **Comparar también movimientos** (`compareMovements`, off by default, display only, no re-query). Opening is never compared. The variation % keeps the mathematical sign (denominator `abs(ref)`), neutral colour.
- **Cut compared periods (ETP-6995).** With a comparison, *Comparado* carries `*` (screen, PDF, Excel, CSV, plus the partial-period note) when the compared month or quarter is not read whole: the compared date is before its end, or the current period starts inside a month / quarter. It does not copy the current column's `*`: Hasta 30/12 by quarter against *Período anterior* reads all of Q3.
- **Columns by period (ETP-6293).** *Columnas* = Mes / Trimestre shows one **closing balance** per month or quarter (the balance at that period's end, cumulative like the Total mode's closing), and no Total column: the last period already ends at Hasta. Each period is read as its own range, so if Desde – Hasta holds a year close, the periods after it differ from the Total mode's closing (with `includeClosingEntries` off the range leaves the R/C entries out, the later periods count them in their opening): income and expense accounts restart at 0 and the result account appears. The contract marks the closing column `period: true` and the hidden `columns` parameter `periodTotal: false`; Opening / Debit / Credit and *Comparar también movimientos* are hidden in this mode. With a comparison each period shows Comparado / Var. / Var. % of its own closing. The *Comparado con* chip then names the mode (*Mismo período del año anterior*), not one date range. Grouping by dimension, the options (`openingEntryAmount`, `includeClosingEntries`) and the balance check work per period as in Total mode (the check reads the range, bucket 0; the PDF prints the same *does not balance* note). An account whose debits and credits cancel out inside every period, with no opening balance, is listed with 0,00 in each column: it has movements, which only Total mode's Debit / Credit show. The MCP `breakdown` lists it too. Screen and PDF show at most the last 12 months or 8 quarters (6 or 4 with a comparison), with a note for the hidden ones; Excel and CSV carry every period (see `docs/dynamic-reports.md` → *Columns by period: how many are shown*).
- **Size.** The chart query has no row cap, only the statement timeout: a large account x dimension grouping can be slow.
- **Drill-down.** Clicking a subaccount (or a dimension row) opens the General Ledger drill panel with the account, project, cost centre, clicked dimension and the **opening-entry toggle** (`openingEntryAmount`, see `report-general-ledger.md`). A summary row is expanded, not drilled. The General Ledger access is checked on its own (ETP-6080).
- **Totals and balance check.** TOTALES is the sum of the roots. A chip reports `balanced` when sum(debit) = sum(credit) and sum(closing) = 0 (tolerance 0.005); with a partial filter (dimension, account range) it is a warning instead of an error.
- **Sign convention.** Raw sums as Classic: debit and credit can be negative (reversals, credit-side postings). Closing = opening + debit - credit.

## Exports
- **Dynamic view:** sends `expandedNodeIds` (or `visibleNodeIds`, the exact rows currently shown, which wins), `compareMode` and `compareMovements`. The templates take the `meta.chartTotals` branch: PDF/HTML, Excel (numeric cells) and CSV (`csvField`). CSV headers name the compared amount. Excel amounts are `#,##0.00` cells, Var. % a real percentage (`0.00%`), and the sheet is named after the report (ETP-6722).
- **By month / quarter (ETP-6293):** the view sends `periodTotal: 'false'`, `compareMovements: 'false'` and, for the PDF, `showLandscape: 'true'`. The templates take a period branch: PDF one closing column per period, at most 8 a page (26 mm columns, measured for -12.345.678,90 at 8 pt; 2 a page with a comparison), Nº and Nombre repeated on each page; Excel and CSV every period (CSV header `ene 26 Comparado (ene 25)`). The three formats end with the partial-period note when a period is cut by the range. Total mode exports are unchanged.
- **Old viewer:** no `expandedNodeIds`, so the flat/grouped shape; output is byte-identical to before ETP-6084.

## Declared divergences
- The new queries (`treeQuery`, `periodQuery`) **include child organisations** (`ad_isorgincluded`, as Classic, P&L and General Ledger). The old `sql.query` and the MCP `TrialBalanceReportHandler.java` filter the exact organisation, so the two viewers and the MCP can differ for an org with children.
- Leaves with no ancestor at the chosen level are shown and counted (the old query dropped them at a coarser level).
- **Classic semantics after a year close (ETP-6065, resolves ETP-6059).** Opening = everything before `dateFrom`; the movements exclude O/R/C entries, except that with `openingEntryAmount` off the O entry dated on `dateFrom` counts as a movement; closing = opening + debit - credit, so a closed year is no longer double-counted. With `includeClosingEntries` on, O/R/C entries inside the range count as movements, those dated `dateTo` included (ETP-6065 QA): over a whole closed year every balance then ends at 0, because the closing entry is counted. Applies to the old viewer and exports, the interactive view (`treeQuery`/`periodQuery`) and the MCP `generate_report_trial_balance` (`includeClosingEntries`). The es_ES entry-type labels ("Asiento de cierre / apertura / regularización") live in the translation module, a separate repo.

## Performance (ETP-6147)
- The interactive view and its exports run `sql.treeQuery` (`tree: 'chart'`), which is already scoped to the tenant.
- The legacy `sql.query` (a render with no expanded nodes) and the Java MCP `TrialBalanceReportHandler` join `c_elementvalue` by ancestor id. Both joins (`ev`, and `anc_ev` inside `is_root`) are now limited to the schema's account element: `ev.c_element_id = (SELECT … FROM c_acctschema_element … elementtype = 'AC' LIMIT 1)`. One `AC` element per schema is the same invariant `acct_tree` relies on. Results are unchanged. Production: 430–821 → 68–206 ms (Node), 338–535 → 26–35 ms (Java), on the client with the largest history.
- Not changed: the legacy `query` filters org by equality (`fa.ad_org_id = '__ORGID__'`), so org `*` returns no rows. `treeQuery` uses the org tree.

## Gap assessment
- Single-currency (schema base currency) only.
- Accounts without activity are excluded unless `showOnlyAccountsWithValue` is off; for a specific zero account use the General Ledger.

## Manual verification
1. Reports list: card titled **Balance de sumas y saldos** (es) / **Trial Balance** (en).
2. Flag on: the view renders at once with the fiscal-year period; set level to Heading and Subaccount, and confirm totals do not change.
3. Group by Contact: subaccounts expand to contact rows; their sum equals the subaccount.
4. Turn on comparison: Closing shows compared value and variation; Debit/Credit only after the movements toggle.
5. Balance chip shows balanced with no filters.
6. Click a subaccount: General Ledger panel opens for it; toggle the opening entry and confirm the opening line changes.
7. Reload: filters, grouping and toggles are restored from the URL.
8. Export PDF, XLSX, CSV from both the dynamic view and (flag off) the old viewer.
9. Columnas = Mes over 6 months: one Saldo final per month, no Total column, no movements toggle; the last month equals the Total mode's closing with the same Hasta (when no closed year ends inside the range). With a comparison, each month shows its compared month. Group by Contact: the contact rows carry a value per month. PDF is landscape, with every month on one page when there is no comparison; Excel/CSV list every month.

## Automated evidence
- `artifacts/report-trial-balance/report-contract.json`: `tree: 'chart'`, `sql.query` / `treeQuery` / `periodQuery`, `amountColumns`, parameters, outputs.
- `artifacts/report-trial-balance/template.hbs`, `template-excel.hbs`, `template-csv.hbs`: both shapes (`{{#if meta.chartTotals}}`).
- `tools/app-shell/test/report-trial-balance-account-blocks.test.js`, `report-trial-balance-account-level.test.js`, `report-trial-balance-dimension-drilldown.test.js`, and the `dynamic/__tests__` vitest suites.
- `e2e/tests/flows/accounting/dynamic-trial-balance.mocked.spec.js` (mocked).
- MCP `breakdown`: `TrialBalanceReportHandlerTest.java` and `TrialBalanceFoldingTest.java` in `com.etendoerp.go`.
- `tools/app-shell/vite-plugins/report-api.js`: dev engine mirror of the core `/query` and `/render` tree path.

## Template links and the CSP (ETP-6558)

The classic (template) preview of this report renders in an iframe that inherits the app CSP, so its drill/document links carry no inline `on*` handler: each link is a `data-report-action` attribute plus kebab-case `data-*` values, turned into the viewer's message by `tools/app-shell/src/components/reports/reportActionBridge.js`.
