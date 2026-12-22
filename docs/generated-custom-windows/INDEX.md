# Generated/custom windows

Functional documentation for the user-facing Schema Forge window surface.

This folder is the entry point for documentation that describes how generated and custom windows behave from a user and QA perspective: goals, routes, expected outcomes, visible errors, and testable verification paths.

## Shared guide

| File | Description |
|------|-------------|
| [app-shell-functional-flows.md](app-shell-functional-flows.md) | Cross-window functional guide for app-shell routes, generated/custom window loading, shared entity behavior, OAuth2 screens, PWA update/recovery flows, role-based menu filtering + the roleless-user "No access" blocking screen (ETP-4514), and the admin-only Roles overview at `/roles` (ETP-4513) |

| [2026-04-23-epic-etp-3504-merge-changelog.md](2026-04-23-epic-etp-3504-merge-changelog.md) | Window-level change log for the `epic/ETP-3504` -> `develop` merge, focused on user-visible generated/custom window deltas |

## People

| File | Description |
|------|-------------|
| [contacts.md](contacts.md) | Visible People entry with custom contacts-specific extensions and multi-entity maintenance flow |
| [business-partner.md](business-partner.md) | Hidden route-only business-partner master/detail window |
| [deal.md](deal.md) | Hidden route-only CRM deal window |
| [activity.md](activity.md) | Hidden route-only CRM activity window |
| [lead.md](lead.md) | Hidden route-only lead qualification window |
| [employee.md](employee.md) | Hidden route-only employee maintenance window |
| [absence.md](absence.md) | Hidden route-only absence tracking window |

## Sales

| File | Description |
|------|-------------|
| [sales-quotation.md](sales-quotation.md) | Custom quotation flow with related documents and draft actions |
| [sales-order.md](sales-order.md) | Custom sales-order flow with fulfillment/invoicing actions and related documents |
| [goods-shipment.md](goods-shipment.md) | Custom shipment flow with invoice/return actions and bulk invoicing cues |
| [sales-invoice.md](sales-invoice.md) | Custom sales-invoice flow with payment-plan and related-document behavior |
| [return-material-receipt.md](return-material-receipt.md) | Generated return-material-receipt flow linked back to sales orders |

## Purchases

| File | Description |
|------|-------------|
| [purchase-order.md](purchase-order.md) | Custom purchase-order flow |
| [goods-receipt.md](goods-receipt.md) | Custom goods-receipt flow |
| [purchase-invoice.md](purchase-invoice.md) | Custom purchase-invoice flow |
| [return-to-vendor-shipment.md](return-to-vendor-shipment.md) | Generated return-to-vendor-shipment flow |
| [matched-purchase-invoices.md](matched-purchase-invoices.md) | Read-only receipt-invoice link consultation window |
| [invoice-inbox.md](invoice-inbox.md) | Custom Invoice Inbox ("Bandeja de facturas", ETP-6049, capability `invoiceInbox`) — upload supplier invoices (drop or pick, one request per file, progress tray) and follow them in a status-filtered list with counters; rows still being read refresh themselves. Review panel (ETP-6050), Confirm/Discard (ETP-6051), payment terms / due date (ETP-6360), payment method (ETP-6890) and listing filters / sort, reprocess, global discount and discarded-document purge (ETP-6361) included |

## Inventory

| File | Description |
|------|-------------|
| [product.md](product.md) | Generated gallery-style product window with custom product panels |
| [product-category.md](product-category.md) | Generated product-category master/detail flow |
| [physical-inventory.md](physical-inventory.md) | Generated physical-inventory flow with custom count-list actions |
| [goods-movements.md](goods-movements.md) | Generated goods-movements flow for stock transfers |
| [internal-consumption.md](internal-consumption.md) | Generated internal-consumption flow: draftMode Confirm (gated on required fields + lines), kebab Void, Post/Unpost from detail/row/bulk (ETP-5445), trimmed list view |
| [warehouse.md](warehouse.md) | Custom warehouse flow with products/transactions tabs |
| [warehouse-storage-bins.md](warehouse-storage-bins.md) | Hidden route-only warehouse storage-bin master/detail window |

## Treasury

Menu group "Tesorería" (ETP-6389): Cobro, Pago, Remesas (moved from Finanzas in ETP-6247), Cuentas, Condiciones de pago and Informes (aging reports only), in that order.

| File | Description |
|------|-------------|
| [payment-in.md](payment-in.md) | Generated payment-in flow with related documents and payment actions |
| [payment-out.md](payment-out.md) | Custom payment-out flow with related documents and multiple child surfaces |
| [remittance.md](remittance.md) | SEPA remittances ("Remesas", ETP-6148, capability `sepaRemittances`). The `remittance` spec over the Classic REM window reuses Classic columns, including REM's own `Remittance_Status` (added in ETP-6148 on `feature/ETP-6148`): list, header form and read-only lines. The Classic process buttons are hidden; selection, XML and settlement come later |
| [financial-account.md](financial-account.md) | Financial account detail: Movimientos, Conciliación (split panel, automatch, bounce pairs and discarded lines since ETP-5581), Extractos importados, cash close and Reconciliaciones |
| [financial-accounts-page.md](financial-accounts-page.md) | Cuentas landing page (ETP-4095) + offline account create / edit / archive (ETP-4096) |
| [financial-account-management.md](financial-account-management.md) | Financial account create / edit / archive, bank connection and bank sync (one sync per account, shared state across its four entry points since ETP-6154), `financial-account` spec endpoint and MCP access (ETP-4096 onwards; split out of `financial-account.md`) |
| [bank-reconciliation.md](bank-reconciliation.md) | Retired generated window (removed in ETP-4100, no menu entry or route). Reconciliation is the Conciliación tab of `financial-account.md` (Tesorería › Cuentas) |
| [match-rule.md](match-rule.md) | Bank Reconciliation matching-rules catalog ("Reglas de matcheo") — first `list-modal` window (grid + create/edit modal, no detail) on generic W CRUD + validation hook |
| [transaction-type.md](transaction-type.md) | Backend-only user-definable lookup behind the match-rule "Tipo de transacción" field — no menu/route; created inline from the selector (W spec + `TransactionTypeHandler`) |
| [aging-receivable.md](aging-receivable.md) | NEO-backed aging report of open receivables per contact (Tesorería › Informes), with a per-contact detail drill-down; interactive viewer behind `treasury-aging-reports` (ETP-6631) |
| [aging-payable.md](aging-payable.md) | Payables counterpart of `aging-receivable.md` (Tesorería › Informes); same interactive viewer behind `treasury-aging-reports` (ETP-6632) |
| [payment-term.md](payment-term.md) | Generated `list-modal` payment-term catalog (grid + compact create/edit popup, no detail view; `/payment-term/<id>` opens the popup): name + days only, key and month offset derived server-side, rename syncs translations (ETP-5978). Moved from Settings in ETP-6389 |

## Finance

| File | Description |
|------|-------------|
| [chart-of-accounts.md](chart-of-accounts.md) | Generated chart-of-accounts maintenance window |
| [cost-center.md](cost-center.md) | Generated cost-center master window (ETP-4892) — flat accounting-dimension catalog, no hierarchy |
| [service-project.md](service-project.md) | Generated Project master window (ETP-4892) — minimal Search Key/Name/Description/Active view of AD window "Service Project" (`C_Project`), sub-tabs and ~65 other header columns excluded |
| [calendar.md](calendar.md) | Custom unified Calendar window (ETP-4478) — merges the retired Fiscal Calendar + Periods windows into one: Create Periods (January-December, April-March, July-June or October-September, ETP-4948, ETP-5407), Periods/Accounting secondary tabs with inline period→document expand (filtered to accounting-relevant document types, ETP-4948), and Close Year/Undo Close Year via a legacy-servlet reflection handler (closes the year's open periods itself, restores them if Classic fails, ETP-6065). Year creation resolves the org's fiscal calendar org-tree-aware (`AccDefUtility`) instead of the first readable one (ETP-4948). No spec of its own — aggregates `fiscal-calendar`, `open-close-period-control` (unchanged), and a new backend-only `end-year-close` spec (same no-menu/no-route shape as `transaction-type.md`). ETP-5577: Create Periods presets the calendar's fiscal-year start and refuses an overlapping year (409); productive-only guided tour; landing page of the First Steps calendar review |
| [assets.md](assets.md) | Generated assets flow with custom setup, sidebar, and amortization surfaces |
| [asset-group.md](asset-group.md) | Generated asset-category master/detail flow — header with conditional depreciation-policy fields (`displayLogicJs`), inline-editable accounting accounts subtab |
| [amortization.md](amortization.md) | Generated amortization master/detail flow (MVP read+draft, sidebar metrics, linked assets) |
| [manual-journals.md](manual-journals.md) | Generated manual-journal (Asientos manuales) master/detail flow with a debit/credit balance footer that blocks save until Σ debit = Σ credit (posting deferred) |
| [recurring-invoice.md](recurring-invoice.md) | Hidden route-only recurring-invoice template window |
| [conversion-rates.md](conversion-rates.md) | Currency Conversion (Conversión de divisas): rates in force per currency, grouped history, manual rates (new currency, new rate, edit, delete); USD/GBP downloaded automatically; feeds the invoice completion guard |
| [general-ledger-configuration.md](general-ledger-configuration.md) | Custom 4-tab accounting schema setup window aligned to the Figma-first ETP-4246 scope |

## Taxes

Menu group "Impuestos" (ETP-6380), in the Finance section right after Finanzas: Impuesto, Categoría de impuesto, Monitor fiscal, Configuración Fiscal, Modelos fiscales and Informes (Tax Report only, `report-viewer?category=taxes`), in that order — Informes is the last entry, as in the other groups. None of them is listed under Finanzas or Configuración any more.

| File | Description |
|------|-------------|
| [tax.md](tax.md) | Generated tax-rate maintenance window |
| [tax-category.md](tax-category.md) | Generated tax-category catalog window (groups tax rates; ETP-4249); read-only in UI, REST and MCP since ETP-6759 |
| [tax-report.md](tax-report.md) | Tax and withholding summaries and invoice navigation from the report preview; interactive view (groupings, tax filters, KPIs, tree exports) behind the backend flag `dynamic-tax-report` (ETP-6618) |
| [fiscal-monitor.md](fiscal-monitor.md) | Custom fiscal monitor window — real-time invoice submission status for SII, TBAI, and Verifactu |
| [fiscal-config.md](fiscal-config.md) | Custom fiscal configuration window — onboarding wizard (SII/TBAI/Verifactu) and ongoing config maintenance; SIF activation through the backend `fiscalSystemCatalog` / `configureFiscalSystem` actions on `sii-config` (ETP-6053) |
| [fiscal-models.md](fiscal-models.md) | Custom fiscal models window — declaration list and per-model detail pages (303, 349, 390) with auto-compute, file generation (390: validated by the AEAT before download) and direct presentation to the AEAT |
| [fiscal-models-390.md](fiscal-models-390.md) | Fiscal models — Modelo 390 detail page (`FmModel390Page`, ETP-5716): registry entry, boxes, Facturas tab, preload from the 303s with the cuadre, AEAT-validated file, telematic filing, manual registration, substitute and incidents (split out of `fiscal-models.md`) |
| [sii-monitor.md](sii-monitor.md) | API-only sub-window — SII invoice submission records consumed by FiscalMonitorPage |
| [monitor-verifactu.md](monitor-verifactu.md) | API-only sub-window — Verifactu invoice submission records consumed by FiscalMonitorPage |
| [tbai-facturas-enviadas.md](tbai-facturas-enviadas.md) | API-only sub-window — TBAI invoice submission records consumed by FiscalMonitorPage |

## Projects

| File | Description |
|------|-------------|
| [project.md](project.md) | Hidden route-only project maintenance window |
| [time-tracking.md](time-tracking.md) | Hidden route-only time-entry window |
| [document.md](document.md) | Hidden route-only document metadata window |

## Reports

| File | Description |
|------|-------------|
| [balance-sheet.md](balance-sheet.md) | Contract-driven financial report — Classic account-report tree (Activo / Patrimonio Neto y Pasivo); behind `dynamic-reports`, an interactive balance at a date with end-date shortcuts, one-day comparisons, Grupo/Epígrafe fold, balance check, ledger drill and the 129 result panel (ETP-6083) |
| [report-journal-entries.md](report-journal-entries.md) | Contract-driven journal book — entries grouped with debit/credit lines for a date range with dimension filters; behind `dynamic-reports`, an interactive entry list (live filters, type and entry-range filters, search, sort, day/month/type grouping, expand in place, entry → ledger drill, exports as shown) (ETP-6513) |
| [report-general-ledger.md](report-general-ledger.md) | Contract-driven General Ledger — per-account movements with opening balance, dimension filters (Product lists every active product) and optional grouping; closing entries follow the Trial Balance toggle; behind `dynamic-reports`, interactive account blocks (live filters, account list, running balance, search, date/amount sort, grouping within the account, entry drill, "Abrir mayor completo" from other drills, exports as shown) (ETP-6512) |
| [profit-loss.md](profit-loss.md) | Contract-driven financial report — the period result as Classic's account-report tree, with contact/product filters and comparison; behind `dynamic-reports`, an interactive view with live filters, columns by month/quarter, a collapsible panel, splits and a ledger/entry/document drill-down; landscape PDF |
| [report-trial-balance.md](report-trial-balance.md) | Contract-driven trial balance — opening/period/closing balances per account with General Ledger drill-down; dynamic view with level fold, dimensions, comparison and exports (ETP-6084) |
| [report-inventory-stock.md](report-inventory-stock.md) | Contract-driven Stock report — units and value per warehouse x product; dynamic view (own flag `dynamic-stock-report`) with stock at a date, grouping, comparison, KPIs, movements/document drill and exports (ETP-6417) |

## Settings

| File | Description |
|------|-------------|
| [organization.md](organization.md) | Custom organization-settings window (ETP-4749) — flattens the Classic Organization/Information AD tabs (window 110) into one tabless screen: identity, fiscal data, and contact details, plus the Certificado digital, IAE and Modelo 390 sections shown only when a fiscal configuration that uses them is active (ETP-5831) |
| [document-sequence.md](document-sequence.md) | Document numbering window (ETP-5190, AD window 112) — prefix/suffix/next-number per sequence, with the Spanish localization prefix rules enforced on write; target of the First Steps invoicing step |
| [price-list.md](price-list.md) | Custom price-list flow with product-price workspace |
| [business-partner-category.md](business-partner-category.md) | Generated business-partner-category master/detail flow behind a thin wrapper; contact type + accounts by type (Accounting tab), list type columns and contact-type quick filter behind the `contact-category-type` flag (ETP-5791) |
| [user.md](user.md) | Generated user window — multi-role template composition with a live permission-preview matrix (ETP-4906) and defaults dependencies |
| [not-posted-documents.md](not-posted-documents.md) | Custom cross-document posting window — aggregates all unposted documents, single-row and bulk Post actions |
| [acct-process-monitor.md](acct-process-monitor.md) | Synthetic admin-only page (ETP-5269; GA since ETP-6425, no feature flag) — gated only by `capability: isAdminOrClientAdmin` in the menu (visual) and by `NeoAccessHelper.isAdminOrClientAdmin` server-side (the real boundary). Status, next automatic run and execution history of the accounting server process, plus a manual run scoped to the caller's own company. No logs, by design |
| [custom-fields.md](custom-fields.md) | Synthetic admin page (ETP-6589) — Settings › Campos personalizados: pick a window (named and grouped like the sidebar) and manage its custom fields: create, edit, order, deactivate/reactivate and delete (only while no record has a value, per `valueCount`) fields of type text, number, date or list with inline options. Gated by `capability: [customFields, isAdminOrClientAdmin]` (flag `custom-fields`) in the menu and the page; the backend refuses everything while the flag is off |
| [conversion-rate-downloader-log.md](conversion-rate-downloader-log.md) | API-only window (ETP-5068) — read-only audit log of automated conversion-rate downloader runs, retired from the Settings menu |

## Scope

Use this folder for:
- shared functional documentation that applies to generated and custom windows
- one-file-per-window functional guides for the current window set
- verification-oriented flow documentation for QA and product review

Do not use this folder for:
- low-level generator implementation notes
- backend architecture documentation
- pipeline internals not visible from the window behavior
