# General Ledger

## Intent
Show the accounting movements of `fact_acct` grouped by account, with an opening balance carried from before the period, so accountants can audit how each account reached its balance. It is also the target of the Trial Balance account drill-down.

## What this report should allow
- Browse the report from the Finance / Reports menu listed as **Libro mayor** (es) / **General Ledger** (en).
- Pick a date range (`From Date`, `To Date`, both required), optionally an account range (`From Account` / `To Account`) and dimension filters, then run.
- Render the report inline as HTML preview and download it as PDF, XLSX, or CSV in landscape orientation.
- Show one group per account (heading: account name, with its code) and one row per movement: Date, Description, Debit, Credit, Balance. Description is the business partner name, or the line description when there is none. The line description drops Etendo's automatic prefix (`DocNo # Contact # Line`) and keeps only the text the user wrote (ETP-6722); a bank transaction line (` # Contact (payment description)`, no document or line number) keeps its payment description; a line with no user text shows an empty description.
- Compute the opening balance (`openingQuery`) from activity strictly before `From Date`; the movements (`sql.query`) from the `[From Date, To Date]` window. Since ETP-6512 the movements follow the Trial Balance's **Incluir asientos de apertura, regularización y cierre del rango** toggle (`includeClosingEntries`, default **off**): off, the period lists no regularization (`R`) or closing (`C`) entry and no opening (`O`) entry except one dated `From Date`; on, it lists them all, the R/C entries dated `To Date` included (ETP-6065 QA: year-end R/C are always dated on the year's last day, so a range ending 31/12 must show them). A ledger opened from a Balance Sheet cell sends the hidden `balanceAtDate=true`, which keeps the R/C dated `To Date` out, and the profit-distribution entry (`D`, 129 to 120) of that day with them (ETP-6292), as the Balance Sheet does: a balance at a date is the one before that day's closing. The opening balance has no such filter, as in the Trial Balance, so both reports give the same balances for the same filters. Before ETP-6512 (ETP-6065) every entry type was always listed, as in Classic; turn the toggle on for that. The MCP `generate_report_general_ledger` (`GeneralLedgerReportHandler.java`) is not changed.
- Scope by organization through `ad_isorgincluded` so child organizations inherit the parent's postings.
- Filter by Contact, Product, Project and Cost Center (multi-select popups). The **Product** picker uses the `product-all` selector: every active product of the client in the role's organizations, services and products without stock included, instead of `product`, which only lists products with stock (ETP-6080).
- Optionally show the accounting dimensions (`showDimensions` toggle) and group results by a dimension (`groupBy`).

## Interaction model
- Route: `/report-viewer?report=report-general-ledger`.
- No back button in the TopBar breadcrumb (ETP-5519, shared by every report in `ReportViewerPage.jsx`); the in-page **Cancelar** button (`action-cancel`) returns to the report catalog.
- Visibility: Finance / Reports menu, category `finance`.
- Implementation type: contract-driven SQL report served by the `report-api` Vite plugin in dev and by the static manifest in production.
- Layout: grouped listing (`type: grouped-listing`) in landscape orientation, default sort by date ascending.
- Drill-down target: the Trial Balance opens this report scoped to one account through the hidden `accountId` parameter (it filters `fact_acct.account_id` directly so the account index is used). Access is checked on this report on its own (ETP-6080).

## Interactive view (flag `dynamic-reports`, ETP-6512)

With the flag on, the report opens `DynamicLedgerView` (contract `body: "ledger"`) instead of the classic viewer:

- **Data time and Refresh (ETP-6601).** The title row shows when the data was read, with a **Refresh** button. Going back to filters already seen sends no request. See [Dynamic reports → Answers kept while the report is open](../dynamic-reports.md#answers-kept-while-the-report-is-open-etp-6601).
- **Live filters.** Each change applies at once; there is no **Run Report** button. The account range and the account list filter the loaded lines in the browser and send no request (ETP-6601); the period, the organization, the dimensions and the closing-entries toggle run one query. Every filter is kept in the URL. Two filters exist only in this view (`dynamicOnly`):
  - **Cuentas** (`accountIds`): pick one or more accounts. The chip shows the codes. The **Desde / A la cuenta** range stays.
  - **Incluir cuentas sin movimientos** (`includeZero`): adds the accounts that have an opening balance and no line in the period.
- **Blocks.** One block per account, open by default:
  - the header shows the code, the name, the period debit and credit, and the closing balance;
  - inside: the opening balance, then one row per line (date, entry number, document type and number, contact and description, debit, credit, running balance);
  - **Expandir todo / Contraer todo** fold all.
- **Search, sort and grouping.**
  - **Search** covers the entry number, document, contact, description, date and amount. It hides lines but never changes a balance; an account whose code or name matches keeps all its lines. It runs on screen only, sends no request and is not kept in the URL.
  - **Sort** is by date or by amount (largest first). Under the amount order the running balance is hidden.
  - **Agrupar por** (contact, product, project, cost centre) groups the lines within each account, each group with its own opening, running balance and subtotal. A contact (or product, …) with an opening balance and no line in the period still gets its group, so the groups add up to the account.
  - 300 lines are shown, then **Mostrar más**.
- **Drill.**
  - A line's entry number opens the side panel at that entry, with the account's lines highlighted.
  - The ledger step of the Profit & Loss, Balance Sheet, Trial Balance and Journal drill panels offers **Abrir mayor completo**. It opens this report in a new tab with the same account, period, org, dimensions and closing-entries toggle, always with **Incluir cuentas sin movimientos** on (ETP-6292), so an account with a balance and no line in the period still shows. From the Trial Balance it also carries **Importe del asiento de apertura al saldo inicial** when on, so the opening is the one of the row clicked. `src=drilldown` gives telemetry `source: 'drilldown'` and is dropped from the URL once read, so a reload counts as a direct link; a remount of the view while the report stays open keeps the source and the session and sends no second `report_opened` (ETP-6512 CP-16).
- **Export.** PDF / Excel / CSV print what is on screen: the same accounts, order, grouping, searched lines and open accounts. The PDF prints each account as the screen (ETP-6512 CP-17): the opening as a balance only, then one **Total** row with the period debit, credit and closing balance (no separate subtotal, no cumulative opening + period row), and at the end the report total (`Total · N cuentas`) and, when sorted by amount, the note that the running balance is hidden. A closed account prints its opening and total in the PDF, and one row with its period sums in Excel / CSV.
- **Document type and entry number** come from the same SQL fragments as the Journal entries report, so an entry has the same number and label in both. Opening, regularization and closing entries read as their translated entry type, and postings from a table without a document type (production, landed costs) as the source window's name, not as `Journal`.

## Reactive behavior and dependencies
- The report does not auto-render; the user must press **Run Report** after picking parameters.
- `dateFrom` and `dateTo` are required (section *Period*). `orgId` and `acctSchemaId` are required but hidden, defaulted from the session (the schema via `autoDefault`).
- `fromAccountId` / `toAccountId` (section *Scope*) depend on `acctSchemaId`, so the selector lists accounts of the chosen schema; the range compares account codes (`ev.value`).
- Dimension filters live in the *Dimensions* section; `groupBy` in *Grouping*.
- `showOpenBalances` is declared but hidden.
- `openingEntryAmount` (ETP-6084) is a hidden toggle, default **false**: when false the report behaves exactly as before (R/C entries stay in the opening balance, correct after a year-end close). The Trial Balance drill sends its own value so the ledger opening matches the row clicked. The MCP `GeneralLedgerReportHandler.java` does not mirror it, by design.

## Performance (ETP-6147)
The `entry_numbers` CTE is shared with the Journal Entries report (the `entry-number` fragment, byte-identical in both contracts). Its schema and fiscal-year date bound, the index it depends on (`EM_ETGO_FACT_SCHEMA_DATE_IDX`) and the uncapped-fetch follow-up (ETP-6932) are described once, in [Journal Entries → Performance](report-journal-entries.md#performance-etp-6147).

## Gap assessment
- The report assumes a single accounting schema per run.
- The legacy `migration-notes.md` records the JRXML field mapping only; the grouping and opening-balance behavior above comes from the contract SQL.

## Manual verification
1. Open the Reports list under Finanzas / Informes and confirm the card shows **Libro mayor** in Spanish locale and **General Ledger** in English locale.
2. Pick a date range with activity, leave the rest empty, and run the report; confirm one group per account with Date, Description, Debit, Credit, Balance.
3. Open the Product filter and confirm it lists services and products without stock, not only products with stock.
4. Filter by a product and confirm only movements of that product remain.
5. Apply a from-account / to-account range and confirm the groups narrow to it.
6. From the Trial Balance, click an account and confirm this report opens scoped to it.
7. Download the report as PDF, XLSX, and CSV and confirm the landscape layout and the same groups in all three.
8. With `dynamic-reports` on, open the report: confirm one open block per account with its opening, lines and running balance, and that the last line's running balance equals the closing.
9. Over a year with a year-end close, compare the account balances with the Trial Balance with the closing-entries toggle off, then on: they match both ways.
10. Pick two accounts in **Cuentas**: only those blocks remain, and the chip shows their codes.
11. Search for an amount and a document number; sort by amount (the running balance hides); group by contact; export PDF / Excel / CSV and confirm they print the same.
12. Click an entry number: the side panel opens at the entry with the account's lines highlighted.
13. From the Trial Balance drill panel, click **Abrir mayor completo**: this report opens in a new tab on the same account and period, and its opening, debit, credit and closing equal the row clicked.

## Automated evidence
- `artifacts/report-general-ledger/report-contract.json` declares the report id, SQL (`query` and `openingQuery`), parameters, sections, columns, groups, and outputs (PDF / XLSX / CSV / HTML). The localized title is `{ en_US: "General Ledger", es_ES: "Libro mayor" }`.
- `artifacts/report-general-ledger/template.hbs`, `template-excel.hbs`, `template-csv.hbs` and `helpers.js` define the rendering per output format.
- `artifacts/report-general-ledger/mock-data.json` provides offline preview data for dev mode (`VITE_MOCK=true`).
- `tools/app-shell/src/pages/ReportViewerPage.jsx` renders the localized title and handles the `trial-balance-drilldown` postMessage that opens this report.
- `tools/app-shell/vite-plugins/report-api.js` mirrors the `product-all` selector for the dev report API (ETP-6080).
- Interactive view (ETP-6512): `tools/app-shell/src/components/reports/dynamic/DynamicLedgerView.jsx`; core `toLedgerAccounts` / `shapeLedger` / `buildRenderLedger` (`cli/src/report-grouping.js`) shared by the screen and `/render` (`meta.ledger`); the `meta.ledger` branch of the three templates. Engine notes: `docs/dynamic-reports.md` → *A non-tree body: the account blocks*.

## Template links and the CSP (ETP-6558)

The classic (template) preview of this report renders in an iframe that inherits the app CSP, so its drill/document links carry no inline `on*` handler: each link is a `data-report-action` attribute plus kebab-case `data-*` values, turned into the viewer's message by `tools/app-shell/src/components/reports/reportActionBridge.js`.
