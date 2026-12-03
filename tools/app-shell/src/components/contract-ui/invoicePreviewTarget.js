// ETP-6516 — the pure half of InvoicePreviewDrawer: which routes it previews and which NEO base it
// reads them from. Kept apart so a host window can decide "preview or navigate" without importing
// the drawer itself (and with it the PDF viewer), which it loads only when a preview opens.

/** The invoice specs the drawer previews. */
export const PREVIEWABLE_INVOICE_SPECS = ['sales-invoice', 'purchase-invoice'];

/**
 * Read an invoice route (`/sales-invoice/<id>`, what `resolveColumnLink` yields) as a preview
 * target `{ spec, id }`. `null` for any other route, so a host previews only invoices and lets every
 * other link navigate.
 */
export function parseInvoicePreviewTarget(to) {
  const [, spec, id] = /^\/([^/?#]+)\/([^/?#]+)\/?$/.exec(to ?? '') ?? [];
  return PREVIEWABLE_INVOICE_SPECS.includes(spec) ? { spec, id } : null;
}

/** The NEO base of another spec: the host window's `apiBaseUrl` with its last segment swapped. */
export function specApiBase(apiBaseUrl, spec) {
  return apiBaseUrl ? `${apiBaseUrl.replace(/\/[^/]+$/, '')}/${spec}` : '';
}
