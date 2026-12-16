# Inventory Stock Report

## Intent
Units and value of stock per warehouse x product, so a warehouse or finance user can see what is on hand, what it is worth, how it changed against another date and where each change came from. Since ETP-6417 the report also runs on the dynamic report engine (its own frontend-only flag `dynamic-stock-report`, independent of `dynamic-reports` and of every other dynamic report), where the user explores it on screen: stock **at a date**, grouping, comparison, KPIs and a drill down to the movements and the source document. Engine mechanics (the `tree: 'groups'` shape, contract keys, `accessReportId`) are in `docs/dynamic-reports.md`; core side in `docs/report-query.md` in `schema_forge_core`.

## What this report should allow
- Browse it from Reports as **Reporte de Stock** (es) / **Inventory Stock Report** (en).
- Download PDF, XLSX or CSV from either viewer.
- Two viewers, same contract (`artifacts/inventory-stock-report/report-contract.json`):

| | Old viewer (flag `dynamic-stock-report` off) | Dynamic view (flag on, `DYNAMIC_REPORT_IDS`) |
|---|---|---|
| Route | `/report-viewer?report=inventory-stock-report` | same route; `ReportViewerPage` switches on the flag |
| Run | press **Run Report** | renders on open, re-queries on every change |
| Data | NEO endpoint `/sws/neo/inventory-stock-report` (`InventoryStockReportHandler`): **current** stock | contract `sql.query`: stock **at a date** |
| Output | HTML from `template.hbs` | native table; exports render `template-groups*.hbs` |

The contract keeps `source: "neo"`. The old viewer, its `/render` and the MCP tool are unchanged.

## Parameters
| Parameter | Notes |
|---|---|
| `dateTo` | "Stock a fecha", required, dynamic view only, no future dates (`noFuture`); shortcuts Hoy / Fin mes ant. / Fin trim. ant. / Fin año ant. |
| `M_Warehouse_ID`, `M_Product_Category_ID`, `M_Product_ID` | multi popup pickers (Almacenes, Categorías, Productos). The product picker is narrowed to the chosen categories |
| `includeZeroStock` | "Incluir productos sin stock", default off |
| `groupBy`, `thenBy` | Agrupar por (warehouse default, category, product, "Sin agrupar") and Y después por (default "Nada") |
| `measure` | Mostrar: Cantidad, unidad y valor (default), Cantidad y unidad, Valor (values `both` / `units` / `value`) |
| `compareDate` | comparison date, hidden, driven by the comparison select: previous month close, same date last year (29/02 becomes 28/02), or another date (default end of the previous month, never after the stock date) |
| `orgId` | required, hidden, from the session |
| `expandedNodeIds` | hidden; its presence on `/render` selects the groups export |

Selections persist in the URL (`docs/dynamic-reports.md`). The Reset button ("Limpiar filtros") and the defaults emit no telemetry.

## Dynamic view behaviour
- **Stock at a date.** Units are rebuilt from `m_transaction` up to the end of `dateTo`. Value = units x the `M_Costing` cost valid at that date (`ETGO_PRODUCT_COST_AT`); the column is labelled "Coste" (the PO's wording, ETP-6417 CP-27; the valuation note under the table still says "coste medio ponderado"). Every product row shows its cost, a product with no stock included (its value stays 0,00); a product with no cost shows "—" (an empty cell in CSV / Excel) and a group row none. For today it equals the old report to the cent. GO tenants cost at Standard, so the value is the standard cost; the valuation method is still pending with Accounting.
- **Grouping.** Up to two levels over warehouse / category / product. Grouped by category alone a product appears once (summed over warehouses); "Sin agrupar" lists warehouse x product as "Producto · Almacén". Group rows carry sums and a child count; unit cost only on products. Level control Nivel 1/2/3, Expandir todo / Contraer, sortable by Concepto / Cantidad / Valor. Each product row shows its **unit of measure** in a Unidad column right after the quantity; a group (or the Total row) whose products all share one unit shows the summed quantity and that unit, one that mixes units (3.723 units + 2,5 kg) shows "—" instead of the quantity (its compared figure and change too) and no unit, while its value in money still sums. The PDF, Excel and CSV follow the same rule (the Excel and CSV leave the cell empty).
- **KPI strip.** Valor del stock (with the currency's own decimals, 37,50 € and never "38 €"; the compared "vs" value and the delta too, and the PDF card), Productos con stock (of N) and Productos sin stock (with a link that shows them). With stock = quantity different from zero; without stock = exactly zero, counted even with the toggle off. The variation of "Productos sin stock" is always neutral (never red or green, in either direction: fewer products without stock is an improvement); the other two cards paint a decrease red (ETP-6417 QA CP-30).
- **Comparison.** Adds compared quantity/value and variations (Var. cantidad / valor, Var. %). Drops show in red, rises neutral, with arrows; "nuevo" when there was nothing before; no arrow at 0,0 %. A row with no change shows "—" in **Var.** and in **Var. %** (never "0,0 %" beside a "—"), also in the PDF; CSV and Excel leave the % empty. **Agotado** = compared stock greater than zero and current stock exactly zero (negative stock is not Agotado). The cost column is hidden while comparing. Turning a comparison on collapses the panel (with a toast), at any viewport width and with any Mostrar value, for the session only (the contract's `layout.autoCollapseOn: ["compare"]`). The same fold applies when the page opens with a comparison already in the URL (reload or shared link): silently, session only, the panel can be reopened from the sidebar, and it stays open when there is no comparison. All three summary cards (value, products with stock, products without stock) show the compared figure and the difference.
- **Drill-down.** Clicking a product opens the movements of that product (and warehouse) from the compare date, or 1 Jan of the stock date's year, to the stock date: opening balance, in/out, running balance, unit cost, type, document number and partner, newest first, with a type filter and search. A movement opens its source document (receipt, shipment, warehouse movement, physical inventory, internal consumption) with every line, the clicked one highlighted, status, related invoice and an **Abrir en Etendo** button. A production has no document view yet: only the movement's own line shows. Both drills inherit the report's access (`accessReportId`).
- **Size.** No row cap on `/query`, only the statement timeout.

## Exports
Verified against `template-groups.hbs`, `template-groups-excel.hbs` and `template-groups-csv.hbs` (the dynamic view's own set; the old viewer keeps `template.hbs`, `template-excel.hbs`, `template-csv.hbs`).
- **PDF/HTML** (`template-groups.hbs`): title, filter grid (including "Comparado con"), a three-card KPI strip (Valor del stock with the currency symbol, Productos con / sin stock, each with "vs" the compared figure when comparing), then the table with the rows currently shown (a collapsed group prints only its subtotal), the **Agotado** tag, a final Total row and a valuation note (the base sentence plus a compared-date sentence when comparing). Columns follow Mostrar (the quantity is followed by its Unidad column); comparing replaces Coste by a two-row header with the two dates, and Var. % for the quantity is printed only when Mostrar is Cantidad y unidad. Money goes through `formatCurrency`, units through `formatNumber`, and Var. % is printed as in the Profit & Loss PDF: signed, two decimals, empty where there is no base.
- **Excel** (`template-groups-excel.hbs`): the Profit & Loss layout. Columns Grupo, Profundidad, Tipo, Código, Nombre, then the stock columns following Mostrar (quantity, then Unidad; compared columns with their dates in the headers); numeric cells, empty where there is no base; one row per node shown plus a Total row. No Agotado marker.
- **CSV** (`template-groups-csv.hbs`): same columns and rows as Excel, dot-decimal machine numbers, Var. % as in the Profit & Loss export (`round2`, empty where there is no base), every text cell through `csvField` (formula neutralisation), then a Total line. No Agotado marker.
- Not verified here: the rendered files themselves (QA opened them live with jsreport in rounds 2 to 4; this guide only reads the templates).

## Declared divergences
- The dynamic SQL and `InventoryStockReportHandler` (old viewer, MCP) answer differently by design: stock at a date vs current stock, cost at a date vs latest cost, zero-stock counting in the KPIs, org scope (natural tree, role-limited warehouses). Only today agrees. Declared in `modules/com.etendoerp.go/docs/neo-headless.md` §4.12.9.
- The product reference (SKU) shows apart from the name, as in the design; the old report joined them as "REF - nombre".
- Differences from the prototype that were kept (modal pickers with OK/Cancel, "Mostrar" as a select, "Limpiar filtros", "Concepto" header, "TOTALES") are listed in `docs/plans/2026-11-30-etp-6417-dynamic-stock-report.md`.

## Gap assessment
- Telemetry KPI definition (D4) is pending: events use `specName: 'stock_report'` (`docs/ops/app-shell-observability.md`).
- Choosing categories silently drops picked products outside them (BUG-13).
- The production-document drill is untested (no data). Debt items are in `flags-registry.json` under `dynamic-stock-report`.

## Manual verification
1. Reports list: card **Reporte de Stock** / **Inventory Stock Report**.
2. Flag on: the view renders at once for today; the total value equals the old viewer's (flag off) with the same filters.
3. Move the date to a past day; units match `m_transaction` up to that day.
4. Group by Almacén then Categoría; expand/collapse; change Nivel.
5. Turn on a comparison; check variations, "nuevo" and Agotado on a product that dropped to zero.
6. Set Mostrar to Valor; the sort and the exports follow it.
7. Click a product, then a movement: movements, then the document with the line highlighted; Abrir en Etendo opens its window.
8. Reload: filters and grouping come back from the URL.
9. Export PDF, XLSX, CSV with a collapsed group and with a comparison; they match the screen. Flag off: the old viewer and its exports are unchanged.
10. A role limited to one organisation sees only its warehouses and cannot read the drills of another.

## Automated evidence
- `artifacts/inventory-stock-report/report-contract.json` (`tree: 'groups'`, `sql.query`, parameters, labels), `template-groups.hbs`, `template-groups-excel.hbs`, `template-groups-csv.hbs`; drill contracts `artifacts/inventory-stock-movements/` and `artifacts/inventory-stock-document/`.
- `artifacts/inventory-stock-report/__tests__/dynamicClassicParity.test.js` (DB-backed parity with the classic computation).
- `tools/app-shell/src/components/reports/dynamic/__tests__/DynamicStockView.vitest.jsx`, `stockReport.vitest.js`; `tools/app-shell/test/report-stock-templates-core-helpers.test.js`, `report-inventory-stock-grouped-cards.test.js`, `report-api-selector-ids.test.js`; `e2e/tests/flows/inventory/dynamic-stock-report.mocked.spec.js`.
- Core: `cli/test/report-groups.test.js`, `report-stock-templates.test.js`, `report-query.test.js`. Go: `StorageDetailCostColumnsIntegrationTest` (`costAt*`), `ReportSelectorsServletTest`.
