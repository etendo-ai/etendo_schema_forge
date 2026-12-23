import { buildDocumentPdfLabels, useDocumentPdf } from './documentPdf.js';
import { SALES_ORDER_PDF_LABEL_KEYS, resolveLabelKeys } from './printableSources.js';

/**
 * The sales order's label overrides, as a plain function of `ui` — so the print flow
 * (`documentPdfRegistry.js`, which has no hooks) builds the very same labels instead of
 * a near-copy that drifts.
 *
 * @param {(key: string) => string} ui
 */
export function buildSalesOrderPdfLabels(ui) {
  // Key map in printableSources.js, which the build also publishes for the server-side
  // render (ETP-6013) — one definition, so the two cannot drift.
  return buildDocumentPdfLabels(ui, resolveLabelKeys(ui, SALES_ORDER_PDF_LABEL_KEYS));
}

export function useOrderPdf(orderId, apiBaseUrl, token, currencyData = null, cacheConfig = null) {
  return useDocumentPdf(orderId, apiBaseUrl, token, 'sales-order', cacheConfig, Boolean(currencyData?.exchangeRate));
}
