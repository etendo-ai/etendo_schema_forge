import { useUI } from '@/i18n';
import {
  fetchJson,
  fetchAll,
  fetchOptionalJson,
  fetchDocumentAssets,
  sortDocumentLines,
  buildCompanyFields,
  buildDocumentPdfLabels,
  computeDiscountBreakdown,
  resolveProductCode,
  resolveDocumentCurrencyCode,
  useDocumentPdf,
} from './documentPdf.js';
import { INVOICE_PDF_LABEL_KEYS, resolveLabelKeys } from './printableSources.js';
import { computeDocumentQrDataUrl } from '../../../../../../templates/reports/helpers/report-html-helpers.js';

// ---------------------------------------------------------------------------
// Build invoice data for the template
// ---------------------------------------------------------------------------
// ETP-6598 — the TicketBAI QR URL and identifier (C_Invoice.EM_Tbai_Url / EM_Tbai_Idtbai,
// com.smf.ticketbai) have no AD field on the invoice tab, so the sales-invoice spec does not
// serve them by default. NEO serves any property a GET names in `_extraProperties`
// (NeoFieldFilter, ETP-5432), so the printable asks for exactly these two. The Java port
// (SalesInvoicePrintableData) sends the same parameter.
export const INVOICE_PDF_HEADER_EXTRA_PROPERTIES = 'tbaiUrl,tbaiIdtbai';

/**
 * Which fiscal QR the invoice prints, from what its header carries — never both.
 *
 * - TicketBAI (ETP-6598) when `tbaiUrl` is filled: the QR encodes that URL verbatim and the
 *   TicketBAI identifier (`tbaiIdtbai`) is printed with it.
 * - Otherwise VERI*FACTU (ETP-4912) when `etvfacQRURL` is filled.
 * - Otherwise none.
 *
 * TicketBAI wins when both are present: the two systems are mutually exclusive by territory
 * (an invoice under a Basque foral regime is outside VERI*FACTU), and `EM_Tbai_Url` is only
 * written once the invoice was actually sent to a Diputacion Foral, so it is the stronger
 * evidence of which system the invoice belongs to. Mirrored by
 * `SalesInvoicePrintableData#fiscalQr` and by the print-sales-invoice contract SQL.
 *
 * @param {object} [header] The `sales-invoice/header` record.
 * @returns {{mode: 'ticketbai'|'verifactu', url: string, id: string|null}|null}
 */
export function selectInvoiceFiscalQr(header) {
  const text = (v) => (typeof v === 'string' ? v.trim() : '');
  const tbaiUrl = text(header?.tbaiUrl);
  if (tbaiUrl) return { mode: 'ticketbai', url: tbaiUrl, id: text(header?.tbaiIdtbai) || null };
  const vfUrl = text(header?.etvfacQRURL);
  if (vfUrl) return { mode: 'verifactu', url: header.etvfacQRURL, id: null };
  return null;
}

export async function buildInvoiceData(invoiceId, base, token) {
  const [header, linesRaw, session] = await Promise.all([
    fetchJson(`${base}/sales-invoice/header/${invoiceId}?_extraProperties=${INVOICE_PDF_HEADER_EXTRA_PROPERTIES}`, token),
    fetchAll(`${base}/sales-invoice/lines?parentId=${invoiceId}`, token),
    fetchOptionalJson(`${base}/session`, token),
  ]);
  const { companyLogoDataUrl, partnerLocation } = await fetchDocumentAssets(session, header, base, token);

  const linesSorted = sortDocumentLines(linesRaw);
  const lines = linesSorted.map((l, idx) => ({
    lineNo: l.lineNo || (idx + 1),
    productCode: resolveProductCode(l),
    productName: l.product$_identifier || l.description || '—',
    quantity: l.invoicedQuantity ?? l.qtyInvoiced ?? 0,
    unitPrice: l.unitPrice ?? l.priceActual ?? 0,
    discount: l.etgoDiscount ? Number(l.etgoDiscount) : null,
    taxName: l.tax$_identifier || l.taxRate || '',
    lineTotal: l.lineNetAmount ?? l.lineAmount ?? 0,
  }));

  const grandTotal = Number(header.grandTotalAmount ?? 0);
  const netAmount  = Number(header.summedLineAmount ?? header.totalLines ?? 0);
  const taxAmount  = grandTotal - netAmount;

  const getGrossLine = (l) => {
    const qty = Number(l.invoicedQuantity ?? l.qtyInvoiced ?? 0);
    if (qty === 0) return 0;
    if (l.listPrice != null) return qty * Number(l.listPrice);
    const lineNet = Number(l.lineNetAmount ?? l.lineAmount ?? 0);
    const disc = Number(l.etgoDiscount ?? 0);
    return disc > 0 ? lineNet / (1 - disc / 100) : lineNet;
  };
  const etgoTotalDiscount = Number(header.etgoTotalDiscount ?? 0);
  const { grossAmount, discountPerProduct, totalDiscountAmt } =
    computeDiscountBreakdown(linesRaw, etgoTotalDiscount, getGrossLine);

  const hasLineDiscount = linesRaw.some(l => Number(l.etgoDiscount ?? 0) > 0);
  const hasAnyDiscount = hasLineDiscount || etgoTotalDiscount > 0;
  const hasTotalDiscount = etgoTotalDiscount > 0;

  // ETP-4912 / ETP-6598 — fiscal QR. The URL is computed and stored by the classic fiscal
  // module (Verifactu: C_Invoice.EM_Etvfac_Qr_Url when the Registro de Facturacion is
  // generated; TicketBAI: C_Invoice.EM_Tbai_Url when the invoice is sent); we only encode it.
  // Reuses the SAME helper the print-* pipeline uses, so the QR is byte-identical on every
  // render path. No URL -> no QR block at all, never a non-fiscal QR on a fiscal invoice.
  // A QR failure must not break the whole PDF.
  let verifactuQrDataUrl = null;
  let ticketbaiQrDataUrl = null;
  let ticketbaiId = null;
  const fiscalQr = selectInvoiceFiscalQr(header);
  if (fiscalQr) {
    try {
      const dataUrl = await computeDocumentQrDataUrl({
        qr_mode: fiscalQr.mode,
        [`${fiscalQr.mode}_qr_url`]: fiscalQr.url,
      }) || null;
      if (fiscalQr.mode === 'ticketbai') {
        ticketbaiQrDataUrl = dataUrl;
        ticketbaiId = dataUrl ? fiscalQr.id : null;
      } else {
        verifactuQrDataUrl = dataUrl;
      }
    } catch (err) {
      console.warn('[useInvoicePdf] fiscal QR generation failed:', err?.message);
    }
  }

  return {
    ...buildCompanyFields(session, header, companyLogoDataUrl, partnerLocation, header.bpAddress),
    documentNo: header.documentNo || '',
    currencyCode: resolveDocumentCurrencyCode(header),
    invoiceDate: header.invoiceDate || header.dateInvoiced || '',
    customerName: header.businessPartner$_identifier || header.businessPartner || '—',
    paymentMethod: header.paymentMethod$_identifier || null,
    paymentTerms: header.paymentTerms$_identifier || null,
    notes: header.description || null,
    lines,
    netAmount,
    taxAmount,
    grandTotal,
    // ETP-5132 — discountPerProduct/totalDiscountAmt from computeDiscountBreakdown
    // come back signed (negative for a negative-quantity/return line), so the
    // gate is "!== 0" (any real discount), not "> 0" (which hid the whole
    // breakdown for that case). Printed value is the sign-flipped magnitude,
    // same convention as DocumentTotalsPanel.jsx and buildOrderData.
    grossAmount:        discountPerProduct !== 0 ? grossAmount : null,
    grossSubtotal:      discountPerProduct !== 0 ? grossAmount : null,
    discountPerProduct: discountPerProduct !== 0 ? -discountPerProduct : null,
    etgoTotalDiscount:  etgoTotalDiscount > 0 ? etgoTotalDiscount : null,
    totalDiscountPct:   etgoTotalDiscount > 0 ? etgoTotalDiscount : null,
    totalDiscountAmt:   totalDiscountAmt !== 0 ? -totalDiscountAmt : null,
    hasAnyDiscount,
    hasTotalDiscount,
    verifactuQrDataUrl,
    ticketbaiQrDataUrl,
    ticketbaiId,
  };
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------
/**
 * The invoice's label overrides, as a plain function of `ui` rather than inlined in the
 * hook — so a non-React caller (the print drawer, via `documentPdfRegistry.js`) builds
 * the very same labels instead of a near-copy that drifts.
 *
 * @param {(key: string) => string} ui
 */
export function buildInvoicePdfLabels(ui) {
  // Key map in printableSources.js, which the build also publishes for the server-side
  // render (ETP-6013) — one definition, so the two cannot drift.
  return buildDocumentPdfLabels(ui, resolveLabelKeys(ui, INVOICE_PDF_LABEL_KEYS));
}

export function useInvoicePdf(invoiceId, apiBaseUrl, token, cacheConfig = null) {
  const ui = useUI();
  const labels = buildInvoicePdfLabels(ui);
  return useDocumentPdf(invoiceId, apiBaseUrl, token, buildInvoiceData, labels, cacheConfig, 'sales-invoice');
}
