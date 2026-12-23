import { useUI } from '@/i18n';
import { requestDocumentPdf } from '@/lib/printables.js';
import {
  fetchJson,
  fetchAll,
  fetchOptionalJson,
  fetchLocationAddress,
  fetchImageDataUrl,
  buildLocationAddressLines,
  usePdfGenerator,
} from '../shared/pdfUtils.js';
import { SHIPMENT_PDF_LABEL_KEYS, resolveLabelKeys } from '../shared/printableSources.js';

export async function buildShipmentData(shipmentId, base, token) {
  const [header, linesRaw, session] = await Promise.all([
    fetchJson(`${base}/goods-shipment/goodsShipment/${shipmentId}`, token),
    fetchAll(`${base}/goods-shipment/goodsShipmentLine?parentId=${shipmentId}&_startRow=0&_endRow=200`, token),
    fetchOptionalJson(`${base}/session`, token),
  ]);
  const [companyLogoDataUrl, partnerLocation] = await Promise.all([
    fetchImageDataUrl(session?.yourCompanyDocumentImageId, base, token),
    fetchLocationAddress(header.partnerAddress, base, token),
  ]);

  const linesSorted = [...linesRaw].sort(
    (a, b) => (Number(a.lineNo) || 0) - (Number(b.lineNo) || 0),
  );
  const lines = linesSorted.map((l, idx) => ({
    lineNo: idx + 1,
    productCode: l.productCode || l['product$_value'] || String(idx + 1),
    productName: l['product$_identifier'] || l.description || '—',
    orderedQty: l.orderLineQty ?? l.orderQuantity ?? 0,
    deliveredQty: l.movementQuantity ?? 0,
  }));

  const org = header.issuerOrg ?? {};
  const customerAddressLines = buildLocationAddressLines(
    partnerLocation,
    header['partnerAddress$_identifier'] || null,
  );

  return {
    companyName: org.name || header['organization$_identifier'] || 'Empresa',
    companyAddress1: org.address1 || null,
    companyAddress2: org.address2 || null,
    companyCityLine: org.cityLine || null,
    companyTaxId: org.taxId || null,
    companyLogoDataUrl,
    documentNo: header.documentNo || '',
    documentStatusLabel: header['documentStatus$_identifier'] || header.documentStatus || '',
    documentStatusClass: ({ CO: 'status-co', DR: 'status-dr' })[header.documentStatus] || 'status-default',
    movementDate: header.movementDate || '',
    customerName: header['businessPartner$_identifier'] || '—',
    customerAddressLines,
    warehouse: header['warehouse$_identifier'] || null,
    salesOrderRef: header['salesOrder$_identifier']?.split(' ')[0] || null,
    notes: header.description || null,
    lines,
  };
}

// ---------------------------------------------------------------------------
// Hook
// ---------------------------------------------------------------------------
/**
 * useShipmentPdf — fetches goods shipment data and renders a delivery note PDF
 * via jsreport. No prices are included in the document.
 *
 * @param {string|null} shipmentId — the shipment record ID
 * @param {string}      apiBaseUrl — e.g. "/sws/neo/goods-shipment"
 * @param {string}      token      — Bearer token
 * @param {Object}      [cacheConfig] — see usePdfGenerator's cacheConfig doc (pdfUtils.js)
 * @returns {{ pdfUrl, pdfBlob, loading, error }}
 */
export function useShipmentPdf(shipmentId, apiBaseUrl, token, cacheConfig = null) {
  const ui = useUI();
  return usePdfGenerator(shipmentId, apiBaseUrl, token, (id, _base, tok) =>
    requestDocumentPdf('goods-shipment', [id], { token: tok, translate: ui }), cacheConfig);
}

export function getShipmentPdfLabels(ui) {
  // Key map in printableSources.js, which the build also publishes for the server-side
  // render (ETP-6013) — one definition, so the two cannot drift.
  return resolveLabelKeys(ui, SHIPMENT_PDF_LABEL_KEYS);
}

/** A hook-free download uses the same server-side printable as the preview. */
export function generateShipmentPdf(recordId, _apiBaseUrl, token) {
  return requestDocumentPdf('goods-shipment', [recordId], { token });
}
