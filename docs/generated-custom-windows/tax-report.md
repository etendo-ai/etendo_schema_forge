# Tax Report

Tax Report (**Informe de Impuestos**) shows tax or withholding totals and the documents behind them for the selected organization and period. Open **Impuestos › Informes › Informe de Impuestos**, or go to `/report-viewer?category=taxes&report=tax-report`.

## Running the report

1. Enter the start and end dates and choose the accounting date or operation date as the basis for the period.
2. Choose sales and receipts, purchases and payments, or both. Select tax or withholding and confirm the currency. Use the optional **Contact** filter to narrow the results.
3. Run the report to review the summaries by tax category and rate and the document details. Use PDF, Excel or CSV for a static export.

## Opening a document from the preview

Click a linked document number in the detail rows to open its invoice in a new tab. The template uses `data-report-action="navigate-invoice"` and `data-invoice-id` in both detail layouts. The [report viewer bridge](../../tools/app-shell/src/components/reports/reportActionBridge.js) handles the click from the preview iframe, where the app CSP governs inline event handlers. Exported documents are static.

## Interactive view (flag `dynamic-tax-report`)

With the backend-only flag `dynamic-tax-report` on for the account, the report opens in the interactive view instead of the classic viewer. Every control applies on change; there is no "Generar informe".

- **Period.** Desde / Hasta (the PDF filter header too), opening on the current quarter up to today. Mes, Trimestre and Año shortcuts, the fiscal year and the date type (accounting or operation date).
- **Data time and Refresh (ETP-6601).** The title row shows when the data was read, with a **Refresh** button. Going back to filters already seen sends no request. See [Dynamic reports → Answers kept while the report is open](../dynamic-reports.md#answers-kept-while-the-report-is-open-etp-6601).
- **Filters.** Contact, Impuesto and Categoría de impuesto (several of each). Impuesto and Categoría de impuesto list the client's own and the System (shared) ones, active ones only (a selection restored from a link still shows its name if the tax was deactivated since). Contact shows each contact's NIF/CIF next to the name (nothing when it has none), so two contacts with the same name can be told apart. The three lists load more rows as you scroll to the end, so every row is reachable without typing (every report's multi-selection lists do the same; only this report shows the NIF/CIF); the selected ones always appear first and checked.
- **Scope.** Ventas / Cobros (default), Compras / Pagos or Ambos. There is no Tipo Impuesto and no Moneda: the report always shows the deductible taxes (non-deductible ones such as recargo de equivalencia in purchases, REBU or IGIC implícito are left out) and every amount is in the organization's currency (its general ledger's, else the client's).
- **Grouping.** By tax, by tax category (then tax) or by rate and contact (then tax); expand all, collapse all and a caret per group. The invoices start collapsed.
- **Cards.** Ventas: base, IVA repercutido, Nº facturas, Nº contactos. Compras: base, IVA soportado, Nº facturas, Nº contactos. Ambos: repercutido, soportado, Diferencia (repercutido − soportado, an indicative figure that does not replace form 303) and Nº facturas. Each card has an info hint.
- **Table.** One section per side, the groups with rate, base, tax and total and their invoice (or, on a rate, contact) counts, and the invoices with Nº Doc., document type (Factura de venta / Factura rectificativa de venta / Factura de compra / Factura rectificativa de compra), Fecha Doc., Fecha Contable, contact (Razón Social), NIF, País, Región, rate and amounts. A side (Ventas / Compras) the filters or the search leave without invoices is not shown, on screen nor in the exports. Importe Total keeps today's behaviour (the invoice total on each tax line).
- **Signs.** Amounts are used as stored, so the interactive totals equal the classic report's. GO stores its corrective invoices (rectificativas, return invoices included) negative, so they subtract. ARC / APC credit memos are only recognised as a legacy category: GO does not produce them.
- **Search and order.** Search by document number, contact, NIF or amount; order by date or tax base, either direction. Both are applied by the server.
- **Opening an invoice.** Click Nº Doc. to open the sales or purchase invoice in a new tab.
- **Exports.** PDF prints the cards and the tree as shown (open groups only), with the screen's date format (dd/MM/yyyy), the rate with its % and the counts in singular or plural ("1 factura", "3 facturas"). Excel and CSV print what is shown, with its total rows: the section total, each group total and the invoices of the open groups (so a column sum double-counts; read the total rows for the totals). Each row names its section, its group path and whether it is a section total, a group total or an invoice. The Excel sheets are named "Informe de impuestos" and "Indicadores". CSV amounts use a dot as decimal separator, as every other report's CSV.
- **MCP.** `generate_tax_report` offers the same grouping, filters, search and order under the same flag, and answers only that tree, in `view` (with `meta`): the classic `purchase` / `sales` sections and their inputs (`taxId`, `showDetails`, `groupByBp`, `bpNameType`), `taxType` and `currencyId` are not offered, and are ignored if sent. `transactionType` defaults to `S` (Ventas / Cobros), as the screen. Date type takes the same values as the screen (`acct` / `operation`; the older `invoiced` still works), and an unknown grouping, order, direction or date type is refused with the accepted values.

**Known limits** (open items of `dynamic-tax-report` in `flags-registry.json`):

- **Not kept in the link.** The URL keeps the organization, the period and the Contact / Impuesto / Categoría de impuesto selections. Grouping, order, date type and Ventas / Compras / Ambos are not kept: F5 or a shared link reopens on the defaults (Ventas / Cobros, by tax, by date ascending). (`tax-view-url-state`)
- **Withholdings** (IRPF) are out of this report's scope. (`withholding-predicate`)

Flag off: the classic viewer and exports, unchanged. Technical reference: [`docs/dynamic-reports.md`](../dynamic-reports.md) (*the tax tree*).

## Verification

Run the report for a period with invoice activity. Open a linked document from the HTML preview and confirm the invoice opens in a new tab. Download a PDF and confirm the document labels print with the standard report styling. The [report template policy tests](../../tools/app-shell/test/report-templates-no-inline-handlers.test.js) and [preview styling tests](../../tools/app-shell/test/report-drilldown-interactive-style.test.js) cover the rendering and the bridge wiring. For the interactive view, turn `dynamic-tax-report` on for the account (locally `etendo.go.flags.dynamic-tax-report=true`, Tomcat restart). Then change the grouping and confirm the side totals do not move, and export the PDF and the Excel with a group open and one closed. `DynamicTaxView.vitest.jsx`, `tax-report-excel-csv-templates.test.js` and `TaxReportHandlerTest` (com.etendoerp.go) cover the view, the exports and the handler.
