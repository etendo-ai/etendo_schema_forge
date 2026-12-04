# Tax Report

Tax Report (**Informe de Impuestos**) shows tax or withholding totals and the documents behind them for the selected organization and period. Open **Impuestos › Informes › Informe de Impuestos**, or go to `/report-viewer?category=taxes&report=tax-report`.

## Running the report

1. Enter the start and end dates and choose the accounting date or operation date as the basis for the period.
2. Choose sales and receipts, purchases and payments, or both. Select tax or withholding and confirm the currency. Use the optional **Contact** filter to narrow the results.
3. Run the report to review the summaries by tax category and rate and the document details. Use PDF, Excel or CSV for a static export.

## Opening a document from the preview

Click a linked document number in the detail rows to open its invoice in a new tab. The template uses `data-report-action="navigate-invoice"` and `data-invoice-id` in both detail layouts. The [report viewer bridge](../../tools/app-shell/src/components/reports/reportActionBridge.js) handles the click from the preview iframe, where the app CSP governs inline event handlers. Exported documents are static.

## Verification

Run the report for a period with invoice activity. Open a linked document from the HTML preview and confirm the invoice opens in a new tab. Download a PDF and confirm the document labels print with the standard report styling. The [report template policy tests](../../tools/app-shell/test/report-templates-no-inline-handlers.test.js) and [preview styling tests](../../tools/app-shell/test/report-drilldown-interactive-style.test.js) cover the rendering and the bridge wiring.
