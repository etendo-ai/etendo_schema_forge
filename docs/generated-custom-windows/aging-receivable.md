# Aging Report (Receivables)

## Intent
Show treasury users how much each contact owes and how overdue it is: the open receivables at an "as of" date, split into aging brackets, so they can chase the oldest debt first. Its payables twin is `aging-payable.md`, which shares everything below except where that guide says otherwise.

## What this report should allow
- Open it from **Tesorería › Informes** (`report-viewer?category=treasury`), card **Antigüedad de Cobros** (es) / **Aging of Receivables** (en). Since ETP-6389 both aging reports live in the treasury category; before, they were under Finanzas › Informes.
- Find it from the global search while typing (e.g. "Antigüedad"), listed under Tesorería, when the role holds a grant on it (see `app-shell-functional-flows.md`, authenticated shell flow).
- Pick the **As of Date** (required). Optionally narrow to one **Contact**, switch on **Show Details**, and change the four bracket limits (**Días Tramo 1–4**, defaults 30 / 60 / 90 / 120). Organization and General Ledger are required but hidden and filled in from the session.
- Contacto lists customers, plus any contact with pending sales invoices (payables lists vendors, plus any contact with pending purchase invoices).
- Interactive view (flag `treasury-aging-reports`): under **Hasta** pick a shortcut (**Hoy**, **Fin mes ant.**, **Fin trim. ant.**, **Fin año ant.**) instead of typing the date, as in the Stock report and the Balance Sheet; the report recalculates at once. Under **Alcance**, right below **Contacto**, tick **Solo vencido** (ETP-6741: computed by the server, `overdueOnly`) to hide the contacts and documents with nothing overdue. The **Actual** column disappears and the last columns read **Total vencido** and **Neto vencido** (Total vencido minus Crédito); the footer adds up what is shown and "Limpiar filtros" unticks it. The PDF / Excel / CSV exports follow the screen in both modes: same mode, the contacts shown after the search, in the screen order, with documents only for the contacts expanded on screen. In Excel / CSV a collapsed contact contributes its contact-level row (both modes), since it has no documents to print. With Solo vencido off the export layout is the classic one.
- Read one row per contact, sorted by contact: Contact · Current · one amount column per aging bracket (the preview builds the bracket headers from the **Días Tramo** limits) · Total · Credits · Net.
- With **Show Details**, read one card per contact listing its documents (document number and date, the number opening the invoice) with a per-contact subtotal, and a grand total after the cards.
- Click a contact name in the summary to open a modal with the same report filtered to that contact, in detail mode. Its "open full report" link opens the report in a new tab under `category=treasury`.
- Download it as PDF (landscape), XLSX or CSV.

## Interaction model
- Route: `/report-viewer?category=treasury&report=aging-receivable`. An old link or favourite with `category=finance` is rewritten to `category=treasury` (see `app-shell-functional-flows.md`, breadcrumb section).
- Breadcrumb: `Tesorería / Informes / Antigüedad de Cobros`; Informes links back to the treasury catalog.
- Menu: a hidden `menu.json` row in the Treasury group (`reportId: "aging-receivable"`, `path: "report-viewer?category=treasury&report=aging-receivable"`). It never shows in the sidebar; the Informes entry (`report-viewer-treasury`) is the way in.
- Implementation type: contract-driven report with `source: "neo"` — `POST /sws/neo/aging-receivable` with `{ "recOrPay": "RECEIVABLES" }`, served by `AgingReportHandler` (bound by `@NeoExtension(spec = "aging-receivable", entity = "aging-receivable")`) in `com.etendoerp.go`. It has **two viewers**, chosen by the frontend-only flag `treasury-aging-reports` (ETP-6631): flag off (default) = the classic viewer described above; flag on = the interactive view below. The handler and the exports' data are the same in both.

## Interactive viewer (flag `treasury-aging-reports` on)
- **Data time and Refresh (ETP-6601).** The title row shows when the data was read, with a **Refresh** button. Going back to filters already seen sends no request. See [Dynamic reports → Answers kept while the report is open](../dynamic-reports.md#answers-kept-while-the-report-is-open-etp-6601).
- Opens **already loaded at today's date**; there is no "Generar informe". Changing the date, the contact or any of the four bracket limits recomputes the report after a short pause (a slower earlier request is cancelled). "Clear filters" returns to today, the default brackets and no contact; neither it nor the opening default counts as a user filter in usage metrics.
- The date field is labelled **Hasta** / **Until**. Show Details is not a switch here: each contact row expands in place to its documents (document number, date, amounts, own balance); expand all / collapse all are available.
- Search a contact name or a document number, sort by contact or by any amount column; the footer adds up the rows shown.
- A document number opens the invoice in a **new tab** (sales invoice for this report).
- PDF / Excel / CSV export uses the same filters. Documents are included when at least one contact is open, otherwise only the contact summary. Known limit: it prints the documents of every contact (not only the opened ones) and ignores the search text and the on-screen sort.
- The flag does not move the menu: the Tesorería sidebar entry **Informes** always sits right after **Condiciones de pago**. Antigüedad de Pagos (ETP-6632) opens the same view behind the same flag.
- Access: a role without access to the organization it asks for gets a "no access to this organization" error (HTTP 403, `ORG_ACCESS_DENIED`) instead of figures; the rule is in `com.etendoerp.go` `docs/neo-headless.md` §8 item 7.
- Technical reference: `docs/dynamic-reports.md` § "Aging reports".

## Access
- Backend: running the report requires the OBUIAPP process grant of Receivables Aging (`0D37A9F6109549DEB058373EF2DAEB6A`); without it the handler answers 403. Its catalog-level check (`isAccessibleForCurrentRole`, read by `NeoAccessHelper` for `etendo_discover` and the report tools) passes with either aging grant, receivables or payables.
- Roles matrix: `ReportAccessCatalog` row `aging-receivable`, category `Treasury` (`TREASURY_CATEGORY`), so "Configuración › Roles" and the user's "Roles del usuario" tab list it under Tesorería › Informes.
- SPA: the treasury catalog opens with the Financial Reports window grant or a grant on either aging report, and its cards are filtered to the reports the role holds. The sidebar's Tesorería › Informes link needs a grant on an aging report (`requiresGroupReport`); the Financial Reports window alone does not show it.

## Manual verification
(Steps 1-7 cover the classic viewer, flag off. With the flag on, also check: it opens loaded at today; editing a bracket limit recomputes without a button (emptying Días Tramo 4 removes that bracket, emptying Días Tramo 1 brings back the four defaults, and a reload keeps it); expanding a contact lists its documents; the invoice number opens a new tab; PDF/Excel/CSV match the screen totals.)
1. As a role with the Receivables Aging grant, open Tesorería › Informes and confirm the **Antigüedad de Cobros** card is there and no finance report is.
2. Run it for today's date and confirm one row per contact with the bracket columns and a Total / Credits / Net that add up.
3. Switch on **Show Details** and confirm one card per contact with its documents, a subtotal per card and a grand total at the end.
4. Click a contact in the summary: the modal shows only that contact in detail mode; its "open full report" link opens a new tab whose URL carries `category=treasury`.
5. Download PDF, XLSX and CSV and confirm they show the same figures; the PDF is landscape.
6. Open `/report-viewer?category=finance&report=aging-receivable` and confirm the URL becomes `category=treasury` and the breadcrumb reads Tesorería.
7. As a role without the grant, confirm the card is missing and a direct `POST /sws/neo/aging-receivable` answers 403.

## Automated evidence
- `artifacts/aging-receivable/report-contract.json` declares the category, NEO endpoint and handler, columns, parameters (sections Periodo / Alcance / Tramos de antigüedad) and outputs; `template.hbs`, `template-excel.hbs`, `template-csv.hbs` and `helpers.js` render it; `mock-data.json` feeds dev mock mode.
- `tools/app-shell/test/report-aging-detail-cards.test.js` (detail cards, subtotals, grand total, bracket columns) and `report-aging-excel-csv-detail.test.js` (one export row per document, Credit / Net) run against both aging reports.
- `tools/app-shell/src/pages/__tests__/ReportViewerPage.vitest.jsx` covers the treasury category gate and `catalogCategoryOf`; `components/__tests__/CommandPalette.vitest.jsx` the global-search listing per grant.
- `com.etendoerp.go`: `RoleAccessMatrixTest` / `SFRolesOverviewTest` pin both aging rows under the `Treasury` category of `reportsMatrix`.

## Template links and the CSP (ETP-6558)

The classic (template) preview of this report renders in an iframe that inherits the app CSP, so its drill/document links carry no inline `on*` handler: each link is a `data-report-action` attribute plus kebab-case `data-*` values, turned into the viewer's message by `tools/app-shell/src/components/reports/reportActionBridge.js`.
