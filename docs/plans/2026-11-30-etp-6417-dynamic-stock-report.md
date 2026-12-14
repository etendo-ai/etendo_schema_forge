# ETP-6417 — Interactive Stock report on the dynamic report engine (plan)

Status: **proposal — D1 and D3 decided, D2 calculation decided (label pending), D4 pending (QA, 2026-12-01)**. Jira: ETP-6417 (story, epic ETP-3504). Related: ETP-6080 (engine + P&L), ETP-6083 (Balance Sheet), ETP-6084 (Trial Balance), ETP-6239 (period columns, collapsible panel), ETP-6147 (report scaling), ETP-6146 (report server).

## 1. Starting point (verified 2026-11-30 in local-env `ETP-6417`)

### Today's Stock report (`inventory-stock-report`)

- Contract `artifacts/inventory-stock-report/report-contract.json`: `source: "neo"`, endpoint `/sws/neo/inventory-stock-report`, **no `sql` block**. Parameters: `M_Product_ID`, `M_Warehouse_ID`, `M_Product_Category_ID` (multi popup pickers), `includeZeroStock` (toggle), `groupBy` (select, default `warehouse`, no options declared). Outputs pdf/xlsx/csv/html.
- Backend `com.etendoerp.go/.../schemaforge/InventoryStockReportHandler.java`: native SQL over `m_product × m_warehouse` + `m_storage_detail` (**current stock only**), org natural tree, unit cost `etgo_product_cost()` (= latest `M_Costing` row), valuation = qty × cost. Does **not** read `groupBy` (grouping happens in the render layer). Also feeds the MCP report tool.
- Live check (GOClient seed): static panel + "Generar informe", grouped cards per warehouse, columns Clave / Producto / Categoría / UoM / Stock disponible / Coste unitario / Valoración.

### The engine (ETP-6080/6083/6084)

- **The interactive engine is Node, not Java.** `POST /api/reports/:id/query` → `schema_forge_core/cli/src/report-query.js` (`handleReportQuery`): session → `assertReportAccess` (`/sws/neo/myreportaccess`) → `loadQueryContract` (**only contracts with `sql.query`**, else 400 `QUERY_NOT_SUPPORTED`) → `assertReportOrgAccess` (`__ORGID__` + `ad_isorgincluded`) → SQL → `buildQueryResponse` → `{ kind: 'tree' | 'rows' | 'split' }`. Exports: `/render` (core `tools/report-server/server.js`; dev twin `tools/app-shell/vite-plugins/report-api.js`).
- The account-tree builders (`report-grouping.js`: `buildAccountReportTree`, `buildPeriodAccountTree`, `buildChartAccountTree`) are **accounting-shaped** (chart nodes, signs, operands, balance check). There is no generic "grouped listing" tree.
- Frontend `tools/app-shell/src/components/reports/dynamic/`: `DynamicReportView` (orchestrator), `DynamicReportPanel` (collapsible panel, apply-on-change), `useReportQuery` (300 ms debounce + `AbortController`), `reportTree.js` (fold/expand), `reportColumns.js` (comparison columns), `DynamicDrillPanel` (side panel), `reportUrlState.js` (URL state), `reportTelemetry.js` (the four `report_*` events). Opt-in per report via `REPORT_FLAG` in `dynamicReports.js`.
- Frontend gaps for a stock report: `warehouse` / `product-category` are not in `PICKER_SELECTORS` (`reportUrlState.js:24`, dropped from the panel); the `includeZeroStock` toggle and `groupBy` options are only offered for `tree: 'chart'` (`DynamicReportView.jsx:125,133-138`); `PopupMultiSelector` lives inside `ReportViewerPage.jsx` (imported by the panel from the page file).
- Feature flag is **visual gating only** (client side); `/query` is not gated.

### Data facts (env DB)

- **Units at a date can be rebuilt from `m_transaction`.** Today, `SUM(movementqty)` per (warehouse, product) equals `m_storage_detail.qtyonhand` for all 104 pairs (0 mismatches). Useful indexes exist: `m_transaction_product_trxprdt`, `m_transaction_movementdate`, `em_etgo_trx_warehouse_idx`.
- **Value ≠ Σ transactioncost.** For the same pairs, Σ signed `transactioncost` differs from qty × `etgo_product_cost` (e.g. SK-003 / Almacén Secundario: 16 500 vs 10 740). Today's report uses qty × latest cost.
- **GO tenants are born with the *Standard* costing algorithm**, not Average (ETP-4760, `OnboardingBaselineService`). GOClient: Standard. Legacy demo clients: Average. The story asks for "coste medio ponderado".
- No code computes stock at a past date or cost at a past date today. `ProductTransactionsHandler.STOCK_AFTER_SQL` has a running balance per transaction (reusable idea, not the query).

### Lessons from the previous migrations (ETP-6084, ETP-6083 — Jira analysis comments)

- **Never touch the current query; add new ones to the same contract.** The Trial Balance kept `sql.query` untouched (old viewer, MCP handler, existing tests) and added `treeQuery` / `periodQuery` for the dynamic view only. For stock: keep `source: "neo"` (old viewer + MCP) and add an `sql` block consumed only by `/query` and the dynamic `/render` path. Verify that `/render` picks the SQL path for the dynamic export while the old viewer keeps the NEO path.
- **No new tree builder.** The Trial Balance used a small core adapter over `buildAccountReportTree` / `buildChartAccountTree`. For stock, first try to express the grouping as chart-tree node rows (`node_id`, `parent_id`, `sort_path`, own amounts) generated in SQL (warehouse → category → product, or the chosen two levels) and reuse the chart path with `amountColumns` (`qty`, `value`, `compare: 'always'`). A new `report-groups.js` builder is the fallback only if the chart path's accounting assumptions (fixed opening/debit/credit/closing fields, signs, balance check) cannot be parameterized cleanly — decide it in a short spike at the start of T2.
- **Order:** core first (published + pin bumped, e.g. "Bump schema_forge_core pin"), then `etendo_schema_forge`; `com.etendoerp.go` only for what the SQL needs. Declared divergences from the old viewer / MCP are documented, not hidden.
- **Validation pattern:** core parity against the current report to the cent; P&L / Balance / TB output unchanged; adapter unit tests; contract + template tests; view vitest; one mocked E2E covering date → scope → grouping → comparison → drill → export; manual QA against the old report.
- **Flag precedent:** ETP-6084 shipped on `dynamic-reports`; ETP-6083 later moved Balance + TB to their own `dynamic-balance-reports` to roll out apart.
- **Process:** the analysis is posted on the Jira story as "Analysis and implementation plan (no development yet)" before DEV; QA posts passes as comments with an artifact.

## 2. Decisions to take before DEV

| # | Decision | Options | Recommendation |
|---|---|---|---|
| D1 | Where the interactive query lives | SQL in the contract vs extending the Java NEO handler | **Decided (2026-11-30): SQL in the contract, as in the previous migrations.** New `sql` block for the dynamic view; `InventoryStockReportHandler` (old viewer + MCP) untouched; parity test (today, same filters → same units and value). Mirrors P&L/Balance/TB, where the SQL contract feeds the screen and a Java port feeds the MCP |
| D2 | Valuation and its label | Story/Confluence §3.1: value at "coste medio ponderado" at the stock date; compared columns use the cost at the compared date. Design (Confluence §3.1): column **"Coste medio"** (Mostrar = Uds. y valor), drill summary "coste medio", movement rows "coste unitario" | **Calculation decided:** qty at date × the `M_Costing` cost valid at that date (equals today's report when date = today). **Label decided (2026-11-30): "Coste medio"**, as in Confluence §3.1, through an i18n key so a rename is one line. **To verify against the prototype** (`claude.ai/artifact/Y49zaRVEch7gdLn1YXfknW`, not shared with us yet) once we get access, and adjust if it differs. Also raise with QA (2026-12-01), together with D4: GO tenants cost at Standard, so the value is the standard cost; Confluence already lists "Método de valoración ... con Contabilidad" as pending **Superseded (PO Valeria, QA 2026-12-04, CP-27): the column is "Coste" (en "Cost"), not "Coste medio", and shows the cost on zero-stock rows too.** |
| D3 | Feature flag | Story: same `dynamic-reports` | **Decided (2026-11-30): `dynamic-reports`, as the story says.** Note: turning it on shows the dynamic stock report to everyone who already has the dynamic P&L/Balance/TB |
| D4 | KPI definition | New `report_filter_applied.type` values (date, warehouse, category, include_zero, grouping, measure) and `report_drilldown.type = movements` | **PENDING** — the developer talks it over with the QA (Valeria) on 2026-12-01 and reports back. Until then, do not close T5 |

## 3. Proposed design (assuming D1 = A, D2 = a, D3 = `dynamic-reports`)

### 3.1 Core engine — `schema_forge_core` (new "grouped listing" shape)

0. **Spike first (see "Lessons"):** try the chart-tree path with SQL-generated group nodes + `amountColumns`; only if it does not fit, implement the shape below.
1. Fallback contract shape `tree: 'groups'`: `sql.query` returns **leaf rows** (one per warehouse × product) with `warehouse_id/name`, `category_id/name`, `product_id/value/name`, `uom`, `qty`, `unit_cost`, `value` and, when comparing, `qty_ref`, `unit_cost_ref`, `value_ref`. Placeholders: `__DATETO__` (stock date), `__COMPAREDATE__`, pickers, `__ORGID__`, `includeZeroStock`.
2. `buildGroupedTree(rows, { groupBy, thenBy, measure, compare })` in a new `report-groups.js` (not in the 1 084-line `report-grouping.js`): 1–2 group levels (warehouse / category / product / none), group subtotals, `childCount`, variation (Δ units, Δ €, Δ %), `soldOut` flag (ref > 0, current = 0), totals and KPI block (stock value, units, products with stock of N, products without stock). Answer `{ kind: 'tree', shape: 'groups', rows, totals, kpis }`.
3. `/render` path for `tree: 'groups'` honouring `expandedNodeIds` / `visibleNodeIds`, measure and comparison (PDF/XLSX/CSV/HTML). CSV through `csvField` (CWE-1236 policy).
4. Drill-down: a second SQL contract **`inventory-stock-movements`** (`kind: 'rows'`): movements of a product (and warehouse) between two dates with opening balance, in/out, running balance, unit cost, doc type, document no., BP / detail, and the source document id + table to open it. Reuses `/query`; no new endpoint type.
5. Security: `assertReportAccess` against a report-access entry for the stock report (existing `INVENTORY_STOCK_REPORT_WINDOW_ID` pseudo-window), `__ORGID__` org check, plus **warehouse filtering by the role's accessible orgs** inside the SQL (`ad_isorgincluded` on `m_warehouse.ad_org_id`) — the story's "solo los almacenes accesibles". Tenancy from session `clientId`.
6. Publish + bump `@etendo-ai/schema-forge-cli` / report-server per `docs/repo-topology.md`.

### 3.2 SQL (as-of-date stock)

- Units at d: `SUM(t.movementqty)` from `m_transaction` with `t.movementdate::date <= d` (decide `movementdate` vs `trxprocessdate` — `movementdate` is the business date the user expects; verify against the regression criterion), grouped by `l.m_warehouse_id, t.m_product_id`; `includeZeroStock` keeps products with any transaction in that warehouse (today's semantics) or all products when no warehouse filter (to confirm).
- Cost at d: lateral pick of `M_Costing` (`datefrom <= d` ordered like `ETGO_PRODUCT_COST`) — prefer a new DB function `etgo_product_cost_at(product, date)` in `com.etendoerp.go` next to `ETGO_PRODUCT_COST` (one source of the ordering rule), used by both the SQL contract and, later, the Java handler.
- Performance (ETP-6147): `EXPLAIN ANALYZE` on a copy of production volume; candidate index `m_transaction (ad_client_id, m_product_id, movementdate)` or a monthly snapshot table if needed. Statement timeout from ETP-6146 applies.

### 3.3 Frontend — `schema_forge/tools/app-shell`

1. `dynamicReports.js`: `REPORT_FLAG['inventory-stock-report']` = the existing `dynamic-reports` key (D3); no new flag. Record the stock report's debt against that flag (feature-debt skill).
2. Panel sections Fecha ("Stock a fecha" + shortcuts Hoy / Fin mes anterior / Fin trimestre anterior / Fin año anterior, no future dates, local calendar day via `dateOnly.js`), Alcance (Almacenes, Categorías, Productos — product picker scoped by selected categories; toggle "Incluir productos sin stock"), Agrupación ("Agrupar por" + "Y después por"), Mostrar (Unidades y valor / Solo unidades / Solo valor), Comparación (cierre mes anterior / misma fecha año anterior with 29/02→28/02 / otra fecha). Driven by contract keys, not by report id (same rule as `dateTo.shortcuts`).
3. Generalize the chart-only gates: offer contract toggles and `groupBy` options for `tree: 'groups'`; add `warehouse`, `product-category` to `PICKER_SELECTORS`.
4. Extract `PopupMultiSelector` from `ReportViewerPage.jsx` into `components/reports/` (no behaviour change) so the panel stops importing a page; keep the committed-value contract (`selectorSelection`).
5. `DynamicReportTable`: group rows with arrow + `childCount`, level selector, Expandir todo / Contraer; sortable headers Concepto / Unidades / Valor; comparison columns; drops in red, rises neutral; **Agotado** badge. Auto-collapse the panel when comparison turns on (1280×720).
6. KPI strip (stock value, units, products with stock of N, products without stock with "mostrar" link) — extend `reportVisuals` with a stock variant chosen by contract key.
7. Context line under the title (Stock a / Almacenes / Categorías / Productos / Comparado con…) with removable chips — reuse the existing chips.
8. Drill panel: breadcrumb Stock › producto · almacén › documento; Movements view (summary + table + search + type filter; period = compare date or 1 Jan of the stock date's year → stock date); Document view (receipt / shipment / movement / physical inventory, highlighted line, related invoice / entry, open the Etendo GO window). Reuse `DynamicDrillPanel` shell.
9. Money via `formatCurrency`, quantities via `formatGroupedNumber` (explicit `maximumFractionDigits`), all requests via `useApiFetch`, all strings in `en_US` + `es_ES`.
10. Telemetry: `specName: 'stock_report'`, the four events with the new types; defaults and "Restablecer filtros" do not emit `report_filter_applied`.

### 3.4 Backend Java — `com.etendoerp.go` (small)

- `ETGO_PRODUCT_COST_AT` DB function (+ export.database).
- Parity JUnit: `InventoryStockReportHandler` (today) vs the new SQL for GOClient-like fixtures — or a Node regression test against the env DB if simpler.
- No change to MCP behaviour in this story (optionally later: `stockDate` parameter for the MCP tool).

## 4. Work split (pipeline DEV → REVIEW → QA → DOCS)

| # | Task | Repo | Agent | Depends on |
|---|---|---|---|---|
| T1 | `etgo_product_cost_at` + SQL contract `inventory-stock-report` (dynamic) + `inventory-stock-movements` + perf measurement | com.etendoerp.go, schema_forge (artifacts) | schema-forge-developer (sonnet, high) | D1, D2 |
| T2 | Core `tree: 'groups'` shape: `report-groups.js`, `/query` + `/render`, descriptor forwarding, tests | schema_forge_core | schema-forge-developer (sonnet, high) | T1 contract shape agreed |
| T3 | Frontend: flag, panel sections, table/grouping/sort/compare, KPIs, context line, `PopupMultiSelector` extraction | schema_forge | schema-forge-developer (sonnet, medium→high) | T2 answer shape |
| T4 | Drill panel (movements + document) | schema_forge | schema-forge-developer | T1 movements contract, T3 |
| T5 | Telemetry + KPI definition follow-up | schema_forge (+ etendo-kpis) | developer + PO | D4 |
| T6 | Tests: core node tests, vitest, mocked Playwright `dynamic-stock-report.mocked.spec.js`, regression (today totals = current report) | all | tester-functional / tester-go | T2–T4 |
| T7 | Docs: `docs/dynamic-reports.md` (groups shape), core `docs/report-query.md`, stock report guide in `docs/generated-custom-windows/` | all | documentarian | T2–T4 |

T1 and the contract shape of T2 can start in parallel once the row shape is fixed; T3 can start against mock data (`mock-data.json`) before T2 lands.

## 5. Risks

- **New engine shape in core**: every consumer of `buildQueryResponse` / `/render` must keep answering exactly as before for existing contracts (run the full core report test suite + the three dynamic mocked e2e).
- **Valuation semantics** (D2) can invalidate the regression criterion if Contabilidad picks transaction cost.
- **Performance** of as-of-date over `m_transaction` on large tenants (ETP-6147); measure before QA.
- **Drift** between the Java MCP handler (current stock) and the SQL contract (at date) — parity test mitigates.
- `/query` is not gated by the flag (same as the other dynamic reports): the endpoint is reachable when the flag is off; access/org checks still apply.
- No pgvector in local-env: irrelevant here.

## 6. Local environment notes

- local-env `ETP-6417`: Tomcat `http://localhost:8084/etendo`, SPA `http://localhost:3104`, PG `55436`, flag `dynamic-reports=true` in `worktree.conf` (D3 decided: stays on this key).
- The main checkout's `gradle.properties` declares `context.name` twice (`etendotwo`, then `etendo`); local-env read the first, Gradle the last, so Tomcat could not find the webapp. Fixed in the environment only by removing the `etendotwo` line.

## Prototype comparison (2026-12-01)

Prototype `claude.ai/artifact/Y49zaRVEch7gdLn1YXfknW` read on 2026-12-01. Confirmed: column label "Coste medio" (D2 closed); drill period starts the day after the compare date, labelled "(desde la fecha de comparación)"; same telemetry events and `report_filter_applied.type` values as ours (input for D4, KPI definition still with QA).

Decision (developer, 2026-12-01): shared-engine differences stay as they are and are listed in the final Jira comment; omissions are fixed; Claude's own decisions are aligned with the prototype.

**For the final Jira comment (shared engine, left as is):**
- Reset button reads "Limpiar filtros" (prototype "Restablecer filtros").
- Panel header text "Los cambios se aplican al momento." (prototype adds "sobre el informe, sin volver a generarlo").
- First column header "Concepto" (prototype changes with grouping: "Almacén › Producto").
- Final row "TOTALES" in the footer (prototype "Total").
- Empty state: only "Sin resultados", KPIs hidden (prototype keeps KPIs and explains what to change).
- Scope selectors open a modal with OK/Cancel (prototype: inline dropdown, applies on each click, search, "Quitar todos").
- "Mostrar" is a select (prototype: segmented buttons).
- Active-filter chips only for filters with a selection (prototype also "Almacenes: Todos", "Incluye: productos sin stock", "(hoy)").
- Export: PDF/Excel/CSV buttons, no HTML (prototype: "Exportar" menu with HTML). Missing in every dynamic report.
- Repo rule, not engine: money cells go through `formatCurrency` (symbol in each cell); prototype shows plain 2-decimal numbers under "Valor (€)".

**Omissions to fix:** KPI "Valor del stock" with € and 0 decimals; "Sin agrupar" rows carry the warehouse ("Producto · Almacén"); "Sin stock" badge; "Nivel 1/2/3" control and initial open of the first level; "Var. €" column for value; footer valuation note; sort moves to the visible measure when "Mostrar" hides it; "Otra fecha" defaults to end of previous month; drill title "Movimientos de stock" and period meta line.

**Claude's decisions to align:** "Productos sin stock" always counted with "Mostrarlos en la tabla" link, and "de N" over the whole scope; "Coste medio" hidden in comparison; units "Var. %" only when measure is units; variations with ▲/▼, "nuevo", "—"; shortcut labels "Fin mes ant." / "Fin trim. ant." / "Fin año ant."; plural scope labels; "Y después por" always visible with "Nada"; comparison options without the date; panel auto-collapse only with measure both and width < 1440, with the toast; drill newest first, whole row clickable, "Stock al {fecha}" and +/− summary; drill document view with all lines, total, status badge and "Relacionados"; product reference (SKU) shown apart from the name, as in the prototype (the original report joined them as "REF - nombre"; developer decided 2026-12-01 to follow the design).

## Prototype alignment — implementation notes (2026-12-01)

Contract and engine facts added by the alignment (for T7 docs):
- `inventory-stock-report` `sql.query` now returns the zero-stock leaves of the scope too, flagged `in_report = false` when the request leaves them out (`includeZeroStock` off); their cost is not computed. `report-groups.js` keeps them out of the tree and the totals and counts them only in the KPIs (`productCount` = "de N", `productsWithoutStock`), so "Productos sin stock" is counted with the toggle off and needs no second request. It also returns `currency` (ISO of `ad_client.c_currency_id`, `kpis.currency`) and `showWarehouse` on an item named by its product with no warehouse group above it.
- A contract parameter may declare `dynamicLabel`: the interactive Stock panel and chips use it instead of `label` (plural scope names), the old viewer keeps `label`.
- `inventory-stock-document` (new, SQL, governed by `accessReportId: inventory-stock-report`): every line of the source document of a movement (`sourceTable` in `M_InOut | M_Movement | M_Inventory | M_Internal_Consumption`, `docId`), with status, partner, warehouses, the first related invoice and whether the document has accounting entries. A production (`M_Production`) has no document contract yet: the drill shows the movement's own line.
- Grouped by category alone, core merges the leaves of a product across warehouses into one item (units and value summed, cost = value / units, no warehouse of its own: the drill uses the Almacenes filter); every other grouping keeps one item per warehouse x product, as the prototype does.
- Deviation from the prototype kept on purpose: the amount variation reads "—" when there is no change (the % column reads "0,0 %" like the prototype).

### Review round 1 (2026-12-01) — REJECT

- B1 (blocker): `dateTo` required + dynamicOnly breaks the old viewer with the flag off → fixing (old viewer skips dynamicOnly params; regression test).
- W2: org scope only descendants vs the old handler's natural tree → fixing to match the current report.
- W3: cost function up to 4× per leaf → compute once per product/date, measure with EXPLAIN ANALYZE.
- N2: warehouse `?ids=` lookup drops inactive warehouses → fixing.
- W1 (release note for the PRs): publish and bump `schema_forge_core` BEFORE the artifacts/SPA reach any environment. With the old core the dynamic view breaks, `accessReportId` is ignored (drill contracts readable without stock-report access) and old-viewer NEO exports may 403 on the org check.
- W4 → tester-go (`ReportSelectorsServlet` `categoryIds` / `?ids=`). W5 → DOCS phase (`docs/dynamic-reports.md`, core `docs/report-query.md`, stock guide, `accessReportId`). W6 → test report line in the PR. W7 = D4, pending QA.
- Pre-existing, not ours: 3 `server.test.js` failures in `filterAndTransformParams` (`cli/src/report-filters.js` untouched).
- Review fixes: the three stock SQL contracts scope orgs by the natural tree (descendants and parents of `orgId`, as the NEO handler's `getNaturalTree`); the stock query computes `etgo_product_cost_at` once per (product, date) in a `MATERIALIZED` CTE; the old viewer's required check and deep-link auto-run skip `dynamicOnly` params (the dynamic view enforces them itself).

## Live test plan (requested 2026-12-01, run after QA)

All live, on the env SPA (flag on) plus a second flag-off SPA for the classic viewer. Test data created only in the env DB.

**Story cases (acceptance criteria + scope §2):** automatic recalculation without "Ejecutar"; past date = stock rebuilt from transactions; today = current report totals; two grouping levels expand/collapse; comparison Var. uds / € / % and "Agotado"; drill units → movements → source document (receipt, shipment, warehouse movement, physical inventory) with highlighted line, related docs and "Abrir en Etendo"; closing balance = report units; exports respect visible state; four `report_*` events with properties (defaults and reset do not emit); role access to warehouses/orgs; date shortcuts and no future dates; product picker scoped by categories; zero-stock toggle and KPI link; sort by Concepto/Unidades/Valor; context line with removable filters; drill period from compare date or 1 Jan; panel auto-collapse at 1280×720; classic viewer unchanged with the flag off.

**Corner cases:** date before any movement; future date typed or in the URL; compare date after / equal to the stock date; stock date 29/02/2024 with "same date last year"; negative stock; product without cost; cost change between the two dates (compared value uses the old cost); product moved to 0 (toggle off/on, "Sin stock"); product in only one warehouse; filters leaving no rows; product selected outside the chosen categories; inactive warehouse/category restored from a link; child org vs parent-defined products, org 0, an org the role cannot access (URL tampering), garbage `dateTo`/`compareDate`/ids in the URL; drill on a category-aggregated leaf, on a product group row and with measure = value only; drill period without movements; warehouse transfer (per-warehouse shift, total unchanged); fractional quantities; CSV with a product name starting with "="; exports with collapsed groups and comparison; rapid filter changes (no stale answer wins); English; 390px mobile.
- QA round 1 fixes: the groups export reads like the screen (compared date in the header, dates under the measures, no average cost when comparing, "nuevo" / ▲▼ / "—"; core `renderVariation` + `groupsCurrencySymbol` in the render meta); core validates every contract `type: 'date'` parameter on `/query` and `/render` (`INVALID_DATE`, 400) and `noFuture: true` ones (`FUTURE_DATE`, 400, a day of slack) — the Stock `dateTo` / `compareDate` declare it; "Productos con / sin stock" count any non-zero stock as with stock; the drill's type filter and document names are the badge kinds (never the AD movement-type name); a custom compared date is never after the stock date (clamped, with a hint).

### Exports checked live with jsreport (2026-12-01)

Until this point PDF/XLSX/CSV had never been exported live (jsreport was not running); only HTML and template tests. jsreport now built and running locally (`make report-build`, `make report-serve-detach`). Live result for Stock with a collapsed warehouse and comparison: PDF matches the screen (collapsed group shows only its subtotal, compared date in the header). CSV/XLSX were flat (one row per warehouse × product, same output collapsed or expanded, no total row, "Var. % valor" empty for "nuevo").

Reference checked live: P&L CSV/XLSX export the visible state — columns `Grupo, Profundidad, Tipo, Código, Nombre, Total`, group rows ("Epígrafe"), children only when the group is expanded, total rows, machine-format numbers. Decision (developer, 2026-12-01): Stock CSV/XLSX follow the migrated reports' line → same pattern. Trial Balance / Balance exports could not be triggered in this session (export buttons not clickable), not compared.

### Audit vs migrated reports (2026-12-01)

Code (developer): delete the temporary `ZzProbeReadableOrgsIntegrationTest.java` before any commit; sync the dev twin `vite-plugins/report-api.js` with the servlet (`ids` for warehouse/product-category, `categoryIds`, natural-tree locators) + its source-reading test; i18n keys for `INVALID_DATE` / `FUTURE_DATE`; PDF prints the KPI strip and the valuation note like P&L; comparison modes declared in the contract (like Balance `compareTo.compareModes`) instead of hardcoded; move `buildReportFilename` out of the page (circular import, flags-registry deferred item); `@covers` for `reportChrome.jsx` / `PopupMultiSelector.jsx`; `ETGO_PRODUCT_COST_AT` with today's date must use the same cutoff as `ETGO_PRODUCT_COST` (now()) so "today" parity holds to the cent.
Tests: parity test handler vs SQL at today (promised in D1/§3.4, missing); `ETGO_PRODUCT_COST_AT` tests.
DOCS: declare the SQL ↔ MCP handler divergence in `neo-headless.md` (MCP has no date; org scope, zero stock, cost) following ETP-6083's precedent; update §4.18 selectors; `docs/ops/app-shell-observability.md` (new types, trigger, drill type, specName); `flags-registry.json` entry (description, testSpecs, deferred items) + feature-debt registration via the skill, `make flag-debt`.
For D4 (QA): `specName: "stock_report"` breaks the "specName = report id" convention (`inventory-stock-report`); `etendo-kpis` `eng_report_*` formulas only cover the three accounting reports.
PR note: Stock has its own drill/KPI/panel components (only partly reusing the shared ones); i18n prefix `stockReport*`.

### QA round 2 — live, with jsreport (2026-12-01) — FAIL

Passed live: BUG-1..7 re-verified; all story cases except the blocked ones; all corner cases (past dates vs m_transaction, today parity in 3 tenants, cost change, negative stock, no cost, zero stock, transfer, fractional, CSV "=", org 0 / parent / denied, garbage URL, rapid changes, 29/02); exports PDF/XLSX/CSV opened (collapsed + comparison, value-only, Sin agrupar, English); layout matrix 1920×1080, 1440×900, 1366×768, 1280×720 OK.
Bugs → developer: BUG-10 (HIGH, 390px table unusable), BUG-9 (EN PDF date formats), BUG-11 (PDF "Agrupar por: none"), BUG-12 (URL compare date after stock date), BUG-13 (products outside new categories not pruned), BUG-14 (drill footer with 0 movements), export Var. % 1 decimal, no arrow at 0,0 %, csvField on CSV comparison headers.
PO decision: BUG-8 — "Agotado" when current stock is negative.
Blocked (need the developer's OK): classic viewer flag-off on :3105 (Tomcat ETGO_ALLOWED_ORIGINS), telemetry delivery (local sink), role-restricted access (child org + role + test user in the env DB).
Test data created in the env DB for GOClient (QA6417-* products, documents, costing rows, inactive warehouse/category): listed in the QA round-2 report; remove before handing the env back.

### QA round 3 — live (2026-12-01) — PASS for what was tested

BUG-9..14, export Var. % 1 decimal, no arrow at 0,0 %, CSV headers: PASS live. Exports (PDF/XLSX/CSV, collapsed + comparison) match the screen. P&L export regression: PASS. Viewport matrix 1920×1080 / 1440×900 / 1366×768 / 1280×720 / 390×844: PASS.
Still open: BUG-8 (PO decision), telemetry delivery, role-restricted access, classic viewer run from a flag-off SPA (all waiting for the developer's OK). Observation: BUG-13 pruning is silent (no message to the user).

### QA round 4 — live (2026-12-01)

PASS: BUG-8 rule (Agotado = compared > 0 and current exactly 0; NOCOST 30→−10 no badge; ZERO 50→0 Agotado; KPI and PDF consistent). Classic viewer flag OFF on :3105 from its UI: run + PDF/XLSX/CSV. Telemetry via a local sink (no external traffic): the four events with specName, reportSessionId, type, durationMs, outcome, source; defaults and "Limpiar filtros" emit nothing. Not exercised: drilldown outcome error, report_panel_toggled. Dev-only: report_opened twice per load (StrictMode). Role access with a user limited to a child org: report, drills, exports, tampered org/warehouse (403/empty), production picker, admin sees all — PASS.
FAIL (low, dev twin only): vite plugin selector twin takes roleOrgIds from the query → sibling org warehouse name visible on the dev SPA → developer fixing.
Out of scope, for the final comment: environment picker lists orgs the role cannot enter; the 403 shows no message.
More env test data this round (QA6417 Org A/B, WH-A/B, role, user qa6417-orga, receipts; ids in QA round-4 report). Remove with the round-2 data before handing the env back.
