/**
 * ETP-6575 / ETP-6760 — the pieces the order «Confirmar» and «Gestionar» popups share, so the
 * Sales Order and Purchase Order windows build the same summary strip and the same selection
 * from ONE implementation (both sit on `ActionChoiceModal`, multiple mode).
 *
 * Plain module on purpose: relative imports only, so `node --test` can load it.
 */
import { formatCurrency } from '../../../lib/formatCurrency.js';
import { isDraftStatus } from '../../../lib/docStatus.js';

/** Shown in the summary while the line count is still being fetched. */
export const LINE_COUNT_PENDING = '…';

/**
 * Subtotal and total shown in the popups' summary strip.
 *
 * Apply etgoTotalDiscount client-side only while the order is still in DR — at
 * that point TotalDiscountService has not yet materialized the ETGO_DTO line, so
 * the server totals are pre-discount and we show the user what the totals WILL be
 * once the order transitions to CO. After CO the totals already reflect the
 * discount and any extra factor would double-apply it.
 *
 * @param {object} d the order record
 * @param {{grossFallbackKey?: string}} [options] `grossFallbackKey`: a second record key read for
 *     the gross total when `grandTotalAmount` is absent (Purchase also reads `grandTotal`).
 *     Omitted → only `grandTotalAmount` is read.
 */
export function orderSummaryAmounts(d, { grossFallbackKey } = {}) {
  const discountPct    = Number(d.etgoTotalDiscount ?? 0);
  const isPreCompletion = isDraftStatus(d.documentStatus);
  const discountFactor = (isPreCompletion && discountPct > 0) ? (1 - discountPct / 100) : 1;
  // Same accounting rule as DocumentTotalsPanel: the displayed total must equal
  // round(net × factor) + round(tax × factor), not round(gross × factor).
  // Avoids the 1-cent double-rounding drift versus the order's right panel and
  // the printed invoice (AEAT/Modelo 303 rule "base + IVA = total").
  const round2        = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
  const grossRaw      = grossFallbackKey ? (d.grandTotalAmount ?? d[grossFallbackKey] ?? 0) : d.grandTotalAmount;
  const grossBase     = Number(grossRaw) || 0;
  const netBase       = Number(d.summedLineAmount ?? d.totalLines ?? grossBase) || 0;
  const totalLines    = round2(netBase * discountFactor);
  // ETP-5132 (confirm-modal regression) — grandTotal must be grossBase as-is, NOT
  // totalLines + a client-recomputed tax delta. grossBase (grandTotalAmount) is
  // ALREADY GET-time-compensated for the pending total discount by
  // AbstractOrderHeaderHandler.applyTotalDiscountToRecord() (ETP-4029) whenever
  // isPreCompletion is true, so re-applying discountFactor here double-discounts
  // it. Only netBase (summedLineAmount) is never backend-compensated, which is
  // why totalLines above still needs the client-side discountFactor.
  const grandTotal    = grossBase;
  return { totalLines, grandTotal };
}

/**
 * ETP-6575 — the summary strip both popups share (same 5 columns as the quotation confirm
 * popup): Pedido, Contacto, Líneas, Subtotal, Total.
 *
 * @param {Function} ui the `useUI()` translator
 * @param {object} d the order record
 * @param {number|null} lineCount goods-line count, `null`/`undefined` while it is being fetched
 * @param {string} [totalTestId] data-testid of the Total column
 * @param {{grossFallbackKey?: string}} [options] forwarded to {@link orderSummaryAmounts}
 */
export function orderSummary(ui, d, lineCount, totalTestId, options) {
  const currency = d['currency$_identifier'] || '';
  const { totalLines, grandTotal } = orderSummaryAmounts(d, options);
  return {
    columns: [
      { key: 'documentNo', label: ui('order') },
      { key: 'contact', label: ui('contact') },
      { key: 'lines', label: ui('lines') },
      { key: 'subtotal', label: ui('subtotal') },
      { key: 'total', label: ui('total'), testId: totalTestId },
    ],
    data: {
      documentNo: d.documentNo || '',
      contact: d['businessPartner$_identifier'] || '',
      lines: lineCount ?? LINE_COUNT_PENDING,
      subtotal: formatCurrency(currency, totalLines),
      total: formatCurrency(currency, grandTotal),
    },
  };
}

/**
 * Checked option ids from the two booleans each popup keeps. The primary document is the
 * shipment on Sales and the receipt on Purchase, hence the ids are parameters.
 */
export const selectedDocIds = (primaryChecked, invoiceChecked, primaryId = 'shipment', invoiceId = 'invoice') =>
  [primaryChecked && primaryId, invoiceChecked && invoiceId].filter(Boolean);
