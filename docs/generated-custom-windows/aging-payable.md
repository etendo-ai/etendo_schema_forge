# Aging Report (Payables)

## Intent
Show treasury users how much the company owes each contact and how overdue it is, split into aging brackets at an "as of" date. Same report as `aging-receivable.md` on the payables side: parameters, columns, detail cards, drill-down, exports, the treasury category (since ETP-6389) and the legacy `category=finance` rewrite all work as described there. This guide only lists the differences.

## Differences from the receivables report
- Card **Antigüedad de Pagos** (es) / **Aging of Payables** (en), in **Tesorería › Informes**.
- Route: `/report-viewer?category=treasury&report=aging-payable`; breadcrumb `Tesorería / Informes / Antigüedad de Pagos`.
- Menu: hidden `menu.json` row in the Treasury group with `reportId: "aging-payable"` and `path: "report-viewer?category=treasury&report=aging-payable"`.
- Backend: `POST /sws/neo/aging-payable` with an empty body, served by `AgingPayableReportHandler` (bound by `@NeoExtension(spec = "aging-payable", entity = "aging-payable")`), which always returns payables and has no `recOrPay` parameter.
- Access: running it requires the OBUIAPP process grant of Payables Aging (`EB4C4053F3B94A17A08D1DD7E89CEB7E`). `ReportAccessCatalog` row `aging-payable`, category `Treasury`.

## Viewers (ETP-6632)
Like receivables, it has two viewers chosen by the frontend-only flag `treasury-aging-reports` (one flag for both aging reports):
- **Flag off (default):** the classic viewer, unchanged.
- **Flag on:** the interactive view described in `aging-receivable.md` § "Interactive viewer": opens loaded at today, recomputes on every filter change, contacts expand in place, date shortcuts (Hoy / Fin mes ant. / Fin trim. ant. / Fin año ant.), "Solo vencido" (server-side `overdueOnly`: no Actual column, Total vencido / Neto vencido; exports follow the screen, a collapsed contact contributes its contact-level row in Excel / CSV in both modes, see `aging-receivable.md`), client-side totals.
- **Contacto** lists vendors plus any contact with pending purchase invoices (selector `bpartner-vendor`).
- A document number opens the **Purchase Invoice** window in a new tab (`docWindow` = `purchase-invoice`).
- Technical reference: `docs/dynamic-reports.md` § "Aging reports" and "Antigüedad de Pagos (ETP-6632)".

## Manual verification
1. As a role with the Payables Aging grant but not the Receivables one, open Tesorería › Informes: only **Antigüedad de Pagos** is listed, and the sidebar shows the Informes entry.
2. Run it and confirm the rows are vendors you owe, not customers.
3. Repeat steps 3–7 of `aging-receivable.md` with `aging-payable`.
4. With `treasury-aging-reports` on: the report opens already loaded at today, without pressing Generar.
5. Change the date, the contact or a bracket limit: the figures recompute live.
6. Expand a vendor: its invoices are listed; the invoice number opens Purchase Invoice in a new tab.
7. Open **Contacto**: it lists vendors plus contacts with pending purchase invoices.
8. Export PDF / Excel / CSV: they respect the active filters.
9. Compare the totals with the classic viewer run with the same parameters: they match.

## Automated evidence
- `artifacts/aging-payable/report-contract.json` and its templates, `helpers.js` and `mock-data.json`.
- The shared tests listed in `aging-receivable.md` → *Automated evidence* run against both reports.

## Template links and the CSP (ETP-6558)

The classic (template) preview of this report renders in an iframe that inherits the app CSP, so its drill/document links carry no inline `on*` handler: each link is a `data-report-action` attribute plus kebab-case `data-*` values, turned into the viewer's message by `tools/app-shell/src/components/reports/reportActionBridge.js`.
