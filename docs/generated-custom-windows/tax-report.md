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
- **Filters.** Contact, Impuesto and Categoría de impuesto (several of each). Impuesto and Categoría de impuesto list the client's own and the System (shared) ones; inactive ones are listed after the active ones and marked "(inactivo)", so an invoice that carries a since-deactivated tax can still be filtered.
- **Scope.** Ventas / Cobros (default), Compras / Pagos or Ambos; Impuesto or Retención; currency (blank = the organization's currency).
- **Grouping.** By tax, by tax category (then tax) or by rate and contact (then tax); expand all, collapse all and a caret per group. The invoices start collapsed.
- **Cards.** Ventas: base, IVA repercutido, Nº facturas, Nº contactos. Compras: base, IVA soportado, Nº facturas, Nº contactos. Ambos: repercutido, soportado, Diferencia (repercutido − soportado, an indicative figure that does not replace form 303) and Nº facturas. Each card has an info hint.
- **Table.** One section per side, the groups with rate, base, tax and total and their invoice (or, on a rate, contact) counts, and the invoices with Nº Doc., document type (Factura de venta / Factura rectificativa de venta / Factura de compra / Factura rectificativa de compra), Fecha Doc., Fecha Contable, contact (Razón Social), NIF, País, Región, rate and amounts. A side (Ventas / Compras) the filters or the search leave without invoices is not shown, on screen nor in the exports. Importe Total keeps today's behaviour (the invoice total on each tax line).
- **Signs.** Amounts are used as stored, so the interactive totals equal the classic report's. GO stores its corrective invoices (rectificativas, return invoices included) negative, so they subtract. ARC / APC credit memos are only recognised as a legacy category: GO does not produce them.
- **Search and order.** Search by document number, contact, NIF or amount; order by date or tax base, either direction. Both are applied by the server.
- **Opening an invoice.** Click Nº Doc. to open the sales or purchase invoice in a new tab.
- **Exports.** PDF, Excel and CSV print the cards and the tree as shown (open groups only). Excel and CSV add, per row, its section, its group path and whether it is a total or an invoice.
- **MCP.** `generate_tax_report` offers the same grouping, filters, search and order under the same flag, and answers the same tree in `view`. Date type takes the same values as the screen (`acct` / `operation`; the older `invoiced` still works), and an unknown grouping, order, direction or date type is refused with the accepted values.

**Known limits** (open items of `dynamic-tax-report` in `flags-registry.json`):

- **Not kept in the link.** The URL keeps the organization, the period and the Contact / Impuesto / Categoría de impuesto selections. Grouping, order, date type, Ventas / Compras / Ambos, Impuesto / Retención and currency are not kept: F5 or a shared link reopens on the defaults (Ventas / Cobros, by tax, by date ascending). (`tax-view-url-state`)
- **The tax pickers list the first 20 rows.** Impuesto and Categoría de impuesto have no paging. Type in the search box to reach any other tax; the selected ones always appear first. (`tax-pickers-first-page`)
- **The MCP answer still carries the classic report.** With the flag on, `generate_tax_report` still declares `taxId`, `showDetails` and `groupByBp`, and still answers the classic `purchase` / `sales` sections next to `view`. `groupByBp` and `showDetails` change only those classic sections, never `view`. (`mcp-legacy-sections`)
- **Retención** filters the non-deductible taxes, as the classic report always did, not the withholding taxes (IRPF). This is pending a functional decision. (`withholding-predicate`)

Flag off: the classic viewer and exports, unchanged. Technical reference: [`docs/dynamic-reports.md`](../dynamic-reports.md) (*the tax tree*).

## Verification

Run the report for a period with invoice activity. Open a linked document from the HTML preview and confirm the invoice opens in a new tab. Download a PDF and confirm the document labels print with the standard report styling. The [report template policy tests](../../tools/app-shell/test/report-templates-no-inline-handlers.test.js) and [preview styling tests](../../tools/app-shell/test/report-drilldown-interactive-style.test.js) cover the rendering and the bridge wiring. For the interactive view, turn `dynamic-tax-report` on for the account (locally `etendo.go.flags.dynamic-tax-report=true`, Tomcat restart). Then change the grouping and confirm the side totals do not move, and export the PDF and the Excel with a group open and one closed. `DynamicTaxView.vitest.jsx`, `tax-report-excel-csv-templates.test.js` and `TaxReportHandlerTest` (com.etendoerp.go) cover the view, the exports and the handler.
